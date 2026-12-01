# Lamp Studio

An iPhone app that controls a Govee H8076 floor lamp over your home Wi-Fi, with a built-in Claude assistant. Built with Expo and React Native. Install it on a phone with [docs/INSTALL.md](docs/INSTALL.md).

Screenshots: _coming soon_

## Develop

```bash
npm install
npm run typecheck   # TypeScript
npm test            # unit tests
npm run web:build   # export the web build to dist-web/
npm run e2e         # build web, run browser tests (npm run e2e -- --no-build to skip the build)
npx expo start      # run the app
```

The iOS build runs in GitHub Actions (`.github/workflows/ios.yml`) and produces an unsigned `LampStudio.ipa`. Architecture: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
