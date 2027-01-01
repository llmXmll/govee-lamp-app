# Lamp Studio

An iPhone and Android app that controls a Govee H8076 floor lamp over your home Wi-Fi, with a built-in Claude assistant. Built with Expo and React Native. Install it on an iPhone with [docs/INSTALL.md](docs/INSTALL.md), or on Android with the steps below.

## Install on Android

1. Open the latest successful [Android build](https://github.com/llmXmll/govee-lamp-app/actions/workflows/android.yml) (you need to be signed in to GitHub) and download **LampStudio-apk**.
2. Unzip it and tap `LampStudio.apk` on the phone.
3. If asked, allow **Install unknown apps**.

Downloads expire after 90 days. To make a new one, run the **Android build** workflow from the Actions tab.

## Develop

```bash
npm install
npm run typecheck   # TypeScript
npm test            # unit tests
npm run web:build   # export the web build to dist-web/
npm run e2e         # build web, run browser tests (npm run e2e -- --no-build to skip the build)
npx expo start      # run the app
```

The iOS build runs in GitHub Actions (`.github/workflows/ios.yml`) and produces an unsigned `LampStudio.ipa`. The Android build (`.github/workflows/android.yml`) produces `LampStudio.apk`. Architecture: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
