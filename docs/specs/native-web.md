# How to test Neville in a browser

The `native/` app is an Expo Router app built for both iOS and web (`web.output: "single"` in `app.json`). Every PR that touches `native/` automatically gets a web preview.

## Per-PR web preview (already set up)

Every PR on this repo receives a **`Vercel – neville-react`** deployment from the `neville-react` Vercel project (rooted at `native/`). It runs `npx expo export --platform web` and deploys the output.

**To open it:** go to the PR's Checks tab → find `Vercel – neville-react` → click "Details". The URL is a preview deployment that proxies `/api/*` and `/voice-samples/*` to the production Next.js host (`getneville.vercel.app`).

The Next.js web app (`getneville.vercel.app`) is a **separate** Vercel project (`Vercel – neville`) and does not include the React Native screens.

## Local web build

```bash
cd native
npm install
npx expo export --platform web   # outputs to native/dist/
# To serve locally:
npx serve dist
```

The local build rewrites `/api/*` to production (`getneville.vercel.app`). To point at a local or preview API:

```bash
EXPO_PUBLIC_API_URL=https://<preview>.vercel.app npx expo export --platform web
```

`src/api.ts` reads `EXPO_PUBLIC_API_URL` and falls back to the production host.

## CI check

The `native` job in `.github/workflows/ci.yml` runs `npx expo export --platform web` on PRs touching `native/` to catch web bundle failures before they reach Vercel.

## Platform limitations in the browser

The following features require a real iPhone and cannot be tested in a browser:

- Audio playback and recording (`expo-audio`, background mode)
- Apple Sign-In (`expo-apple-authentication`)
- Native secure storage (`expo-secure-store`)
- Push notifications

For those, use an EAS TestFlight build (see [`docs/specs/versioning.md`](versioning.md)).

## Architecture reference

See [`docs/specs/native-ios.md`](native-ios.md) for the full one-UI-codebase decision and platform seams.
