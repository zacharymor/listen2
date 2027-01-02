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

`npm test` runs the login flow against stand-ins for Google and Spotify. Vercel updates the database tables before each build.

Google and Spotify only return to the addresses registered above, so sign-in does not work on Vercel preview URLs.
