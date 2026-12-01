# Lamp Studio (Govee H8076 floor lamp iPhone app)

Read `docs/ARCHITECTURE.md` first: it defines the layers, the module APIs every file must export,
the screens and the build/install path. Protocol facts live in `docs/research/PROTOCOL.md`.

- Expo SDK 58 / React Native 0.88 / expo-router / TypeScript strict. See AGENTS.md for Expo rules.
- iOS only, installed unsigned via Sideloadly (free Apple ID): no paid entitlements, no multicast.
- Run `npm run typecheck` and `npm test` before every commit.
- In the cloud sandbox use `EXPO_OFFLINE=1 npx expo install <pkg>`; docs.expo.dev is blocked.
- Keep pure logic (src/lib/color.ts, src/lib/engine, schemas, packets) free of React Native imports.
- The owner (Apurv) has ADHD: UI must stay simple first, details behind Studio.
