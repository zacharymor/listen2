#!/usr/bin/env bash
# Sets up listen2's stem splitter in a Google Cloud project, then times one 4-minute test song.
# Run it in Cloud Shell: bash gpu/setup.sh PROJECT_ID
# Running it again is safe: it updates what is there.
set -euo pipefail
cd "$(dirname "$0")"

PROJECT="${1:-}"
REGION=us-central1
JOB=listen2-stems
SITE="${SITE:-https://listen2.app}"
VERCEL_TEAM="${VERCEL_TEAM:-zachary-mors-projects}"
VERCEL_PROJECT="${VERCEL_PROJECT:-listen2}"
BUDGET="${BUDGET:-30}"

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }

if [ -z "$PROJECT" ]; then
  echo "Add your project's ID: bash gpu/setup.sh PROJECT_ID"
  echo "Your projects:"
  gcloud projects list --format='table(projectId,name)'
  exit 1
fi
NUMBER=$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')
export CLOUDSDK_CORE_PROJECT="$PROJECT" CLOUDSDK_CORE_DISABLE_PROMPTS=1

BILLING=$(gcloud billing projects describe "$PROJECT" --format='value(billingAccountName)')
if [ -z "$BILLING" ]; then
  echo "This project has no billing account yet. Link one, then run this again:"
  echo "https://console.cloud.google.com/billing/linkedaccount?project=$PROJECT"
  exit 1
fi

say "1/7 Turning on the Google services it needs"
gcloud services enable run.googleapis.com artifactregistry.googleapis.com cloudbuild.googleapis.com \
  storage.googleapis.com iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com billingbudgets.googleapis.com

say "2/7 Setting a budget alert of \$$BUDGET a month (an email, not a hard stop)"
if gcloud billing budgets list --billing-account="${BILLING#billingAccounts/}" --format='value(displayName)' 2>/dev/null | grep -qx "listen2 stems"; then
  echo "Already there."
else
  gcloud billing budgets create --billing-account="${BILLING#billingAccounts/}" --display-name="listen2 stems" \
    --budget-amount="$BUDGET" --filter-projects="projects/$NUMBER" \
    --threshold-rule=percent=0.5 --threshold-rule=percent=0.9 --threshold-rule=percent=1.0 >/dev/null \
    || echo "Couldn't create it. Please add one yourself: https://console.cloud.google.com/billing/budgets"
fi

say "3/7 Making a private bucket that deletes songs after a day"
BUCKET="$PROJECT-listen2-stems"
gcloud storage buckets describe "gs://$BUCKET" >/dev/null 2>&1 || gcloud storage buckets create "gs://$BUCKET" \
  --location="$REGION" --uniform-bucket-level-access --public-access-prevention --soft-delete-duration=0
SETTINGS=$(mktemp -d)
echo '{"rule":[{"action":{"type":"Delete"},"condition":{"age":1}}]}' > "$SETTINGS/lifecycle.json"
echo "[{\"origin\":[\"$SITE\"],\"method\":[\"PUT\",\"GET\"],\"responseHeader\":[\"Content-Type\",\"x-goog-content-length-range\"],\"maxAgeSeconds\":3600}]" > "$SETTINGS/cors.json"
gcloud storage buckets update "gs://$BUCKET" --lifecycle-file="$SETTINGS/lifecycle.json" --cors-file="$SETTINGS/cors.json"

say "4/7 Making two accounts: one for the GPU, one for the website"
account() { gcloud iam service-accounts describe "$1@$PROJECT.iam.gserviceaccount.com" >/dev/null 2>&1 \
  || gcloud iam service-accounts create "$1" --display-name="$2"; }
# A new account can take a little while to exist everywhere.
retry() { for _ in 1 2 3 4 5 6; do "$@" >/dev/null && return; sleep 10; done; "$@" >/dev/null; }
account listen2-gpu "listen2 stem splitter"
account listen2-web "listen2 website"
GPU="listen2-gpu@$PROJECT.iam.gserviceaccount.com"
WEB="listen2-web@$PROJECT.iam.gserviceaccount.com"
for member in "$GPU" "$WEB"; do
  retry gcloud storage buckets add-iam-policy-binding "gs://$BUCKET" --member="serviceAccount:$member" --role=roles/storage.objectAdmin
done
# Lets the website sign upload and download links, and start the job as the GPU account.
retry gcloud iam service-accounts add-iam-policy-binding "$WEB" --member="serviceAccount:$WEB" --role=roles/iam.serviceAccountTokenCreator
retry gcloud iam service-accounts add-iam-policy-binding "$GPU" --member="serviceAccount:$WEB" --role=roles/iam.serviceAccountUser

say "5/7 Letting listen2 on Vercel, and nothing else, use the website account (no keys to store)"
gcloud iam workload-identity-pools describe vercel --location=global >/dev/null 2>&1 \
  || gcloud iam workload-identity-pools create vercel --location=global --display-name=Vercel
gcloud iam workload-identity-pools providers describe vercel --location=global --workload-identity-pool=vercel >/dev/null 2>&1 \
  || gcloud iam workload-identity-pools providers create-oidc vercel --location=global --workload-identity-pool=vercel \
    --issuer-uri="https://oidc.vercel.com/$VERCEL_TEAM" --allowed-audiences="https://vercel.com/$VERCEL_TEAM" \
    --attribute-mapping=google.subject=assertion.sub
retry gcloud iam service-accounts add-iam-policy-binding "$WEB" --role=roles/iam.workloadIdentityUser \
  --member="principal://iam.googleapis.com/projects/$NUMBER/locations/global/workloadIdentityPools/vercel/subject/owner:$VERCEL_TEAM:project:$VERCEL_PROJECT:environment:production"

say "6/7 Building the splitter with Meta's weights inside (the slow part)"
gcloud artifacts repositories describe listen2 --location="$REGION" >/dev/null 2>&1 \
  || gcloud artifacts repositories create listen2 --location="$REGION" --repository-format=docker
# New projects build as this account, which may start without the right to.
retry gcloud projects add-iam-policy-binding "$PROJECT" --condition=None \
  --member="serviceAccount:$NUMBER-compute@developer.gserviceaccount.com" --role=roles/cloudbuild.builds.builder
IMAGE="$REGION-docker.pkg.dev/$PROJECT/listen2/stems:latest"
gcloud builds submit . --tag="$IMAGE" --timeout=3600
# A GPU each for vocals, drums and bass. They exist only while a song is being split, a task can't run
# longer than 15 minutes, and a failed one isn't retried, so a split has a highest possible price.
gcloud run jobs deploy "$JOB" --image="$IMAGE" --region="$REGION" --service-account="$GPU" \
  --gpu=1 --gpu-type=nvidia-rtx-pro-6000 --no-gpu-zonal-redundancy --cpu=20 --memory=80Gi \
  --tasks=3 --parallelism=3 --max-retries=0 --task-timeout=15m \
  --add-volume="name=songs,type=cloud-storage,bucket=$BUCKET" --add-volume-mount=volume=songs,mount-path=/songs
retry gcloud run jobs add-iam-policy-binding "$JOB" --region="$REGION" --member="serviceAccount:$WEB" --role=roles/run.jobsExecutorWithOverrides
# To see whether a split is still running.
retry gcloud projects add-iam-policy-binding "$PROJECT" --condition=None --member="serviceAccount:$WEB" --role=roles/run.viewer

say "7/7 Timing a 4-minute test sound at the highest quality"
TEST="timing-$(date +%s)"
python3 - "$SETTINGS/song.wav" <<'PY'
import array, math, random, sys, wave
rate, seconds = 44100, 240
loop = array.array("h", (int(9000 * math.sin(i * f / rate * 2 * math.pi) + random.gauss(0, 900))
                         for i in range(rate) for f in (220, 330)))
with wave.open(sys.argv[1], "wb") as file:
    file.setnchannels(2); file.setsampwidth(2); file.setframerate(rate)
    file.writeframes(loop.tobytes() * seconds)
PY
gcloud storage cp "$SETTINGS/song.wav" "gs://$BUCKET/jobs/$TEST/song.wav"
START=$(date +%s)
gcloud run jobs execute "$JOB" --region="$REGION" --wait --update-env-vars="JOB_ID=$TEST,QUALITY=highest"
WAIT=$(($(date +%s) - START))
for stem in vocals drums bass; do gcloud storage cat "gs://$BUCKET/jobs/$TEST/$stem.json"; echo; done | tee "$SETTINGS/results"
gcloud storage ls "gs://$BUCKET/jobs/$TEST/other.flac"

say "Done. Send Claude these lines:"
echo "GCP_PROJECT_ID=$PROJECT"
echo "GCP_PROJECT_NUMBER=$NUMBER"
echo "Wait for a 4-minute song: $WAIT seconds"
cat "$SETTINGS/results"
