# listen2

Sign up with Google, connect a Spotify account, and see the song you are playing. Lives at https://listen2.app.

listen2 is private for now: only the Google account in `OWNER_EMAIL` can sign in, and `proxy.ts` turns everyone else away from every page and endpoint except the login. If the variable is missing, nobody can sign in.

Built with Next.js, [Better Auth](https://better-auth.com) and Postgres, and hosted on Vercel.

## Setup

Copy `.env.example` to `.env.local` and fill it in. In production the same names go in the Vercel project's environment variables, with `BETTER_AUTH_URL=https://listen2.app`.

**Google** ([console](https://console.cloud.google.com/auth/clients)): create an OAuth client of type "Web application" with these redirect URIs, then publish the app under Audience so that anyone can sign in.

- `https://listen2.app/api/auth/callback/google`
- `http://127.0.0.1:3000/api/auth/callback/google`

**Spotify** ([dashboard](https://developer.spotify.com/dashboard)): create an app that uses the Web API, with these redirect URIs.

- `https://listen2.app/api/auth/callback/spotify`
- `http://127.0.0.1:3000/api/auth/callback/spotify`

On Spotify's Personal tier, only the app's owner and up to five people added under User Management can connect. Opening it to everyone needs [Business tier](https://developer.spotify.com/personal/documentation/web-api/concepts/access-tiers).

## Run it

```sh
npm install
npm run db:migrate
npm run dev
```

Open http://127.0.0.1:3000, not `localhost`, which Spotify does not accept.

The dashboard checks Spotify for the current song every five seconds while the page is visible. The waveform is generated from the song's ID, because Spotify does not offer audio analysis to new apps.

Spotify has no API for Jams, so listen2 cannot start one or tell whether it is still going. The Jam QR code is made from the invite link a person pastes on the dashboard, and stays until they replace or remove it.

## Stem splitter demo

`/stems` takes a YouTube link or an audio file, cuts a clip of 10 to 60 seconds in the browser, and sends it to the public [Stem Fission](https://huggingface.co/facebook/stem-fission) demo on Hugging Face (`hugging-apps/stem-fission`), which returns vocals, drums, bass and other. The page plays them together with mute and solo, and offers each as a WAV download.

`/api/youtube-audio` fetches a video's audio with [youtubei.js](https://github.com/LuanRT/YouTube.js) and hands it to the browser in 3 MB parts, because Vercel limits the size of a function's response. Videos longer than 15 minutes are refused.

The Hugging Face demo runs on shared free GPUs, so it can queue, and each visitor has a daily allowance of GPU time. Set `HF_TOKEN` to a Hugging Face access token to split through `/api/stems` with that key's larger GPU allowance: the browser uploads the clip to the demo, and the server runs the split with the key, so the key never reaches the browser. Without it, the browser calls the demo anonymously. Every visitor's splits then count against the key's allowance. Set `NEXT_PUBLIC_STEM_SPACE` to use another copy of the demo, such as one you run yourself.

### On our own GPUs

With `GCP_PROJECT_ID` and `GCP_PROJECT_NUMBER` set, `/stems` splits whole songs of up to 10 minutes on Google Cloud instead, with the full-size model. `gpu/setup.sh` creates everything there. In [Cloud Shell](https://shell.cloud.google.com/), with the ID of a project that has billing turned on:

```sh
git clone https://github.com/zacharymor/listen2 && bash listen2/gpu/setup.sh PROJECT_ID
```

It ends by splitting a 4-minute test sound and printing how long that took and the two variables to set in Vercel.

- **The GPUs** are a Cloud Run job (`gpu/main.py`) with three tasks: vocals, drums and bass each get an RTX PRO 6000, and "other" is what they leave of the song. A job is paid for only while it runs. A Cloud Run service would be simpler to call, but can stay up, and be charged, for 15 minutes after each song.
- **The songs** go from the browser straight into a private bucket through a signed link, and are deleted after a day.
- **Access:** Vercel proves who it is to Google with a short-lived token, so there are no Google keys. Only the production site is accepted, and it can start the job and use the bucket, nothing else.
- **Cost limits:** a split is started at most once, failed tasks are not retried, and a task is stopped after 15 minutes. The script also sets a monthly budget alert, which sends an email but does not stop anything.

## Sound match

`/sounds` compares a person's own audio files by sound. The browser runs LAION's [CLAP music model](https://huggingface.co/laion/larger_clap_music_and_speech) (Apache 2.0, in the ONNX version from `Xenova/larger_clap_music_and_speech`) with Transformers.js, so it needs no key and no GPU, and the audio is never uploaded. Only the title, length, file hash and a 512-number fingerprint are saved, in the `song` table. The files stay in the browser's IndexedDB for playback.

`lib/sonic.ts` ranks matches by how closely the fingerprints point the same way, after taking away what all music shares. That average, and the spread used for genre and mood guesses, come from 120 clips of the GTZAN set. On those clips the closest match had the same genre 92% of the time, and the genre guess was right 60% of the time.

Spotify's [developer policy](https://developer.spotify.com/policy) forbids feeding its content into machine learning models, so nothing from Spotify may be used here.

`npm test` runs the login flow against stand-ins for Google and Spotify. Vercel updates the database tables before each production build. Preview builds share the live database and leave it alone.

Google and Spotify only return to the addresses registered above, so sign-in does not work on Vercel preview URLs.
