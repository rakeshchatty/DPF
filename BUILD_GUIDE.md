# DPF Care — Android & iOS EAS Build Project

This package is the supplied DPF Care Expo project prepared for EAS cloud builds.

## Included
- Current `App.tsx` and Supabase functions/schema from the uploaded project
- DPF Care business logo and app icon
- Expo app identifiers and native icon/splash configuration
- `eas.json` profiles for Android APK, iOS Simulator, Android production AAB, and iOS TestFlight/App Store IPA
- Existing public Supabase URL and publishable client key in EAS profile env (these are client-side public values, NOT a service-role key)

## App identity
- Display name: DPF Care
- Slug: dpf-care
- Android package / iOS bundle identifier: `com.dpfproclean.dpfcare`
- URL scheme: `dpfcare`

The bundle/package identifier must be unique in Google Play and Apple Developer. If it is already registered by another app/account, change BOTH identifiers in `app.json` before the first production build. Do not change them after publishing without a migration plan.

## Prerequisites
1. Install current Node.js LTS.
2. Create/sign in to an Expo account: https://expo.dev
3. For iOS physical-device/TestFlight builds, have an active Apple Developer Program membership and App Store Connect access.
4. From this folder, install dependencies with `npm ci`.

## One-time EAS setup
Run from this project folder:

```bash
npx eas-cli@latest login
npx eas-cli@latest build:configure
```

When prompted, create/link an EAS project. EAS will add `extra.eas.projectId` to `app.json`; keep that generated value.

## Build an Android APK for direct installation
```bash
npx eas-cli@latest build --platform android --profile preview
```
After the cloud build finishes, open the build URL and download the APK to an Android phone. Allow installation from the browser/files app if Android asks.

## Build an iOS Simulator app
```bash
npx eas-cli@latest build --platform ios --profile preview
```
This profile creates an iOS Simulator build (`.app` inside a simulator archive); it is for the iOS Simulator on a Mac, NOT direct installation on a normal iPhone.

## Build iOS for iPhone using TestFlight
```bash
npx eas-cli@latest build --platform ios --profile production
```
EAS will ask to connect Apple Developer credentials and configure signing. After the IPA build completes, submit it:

```bash
npx eas-cli@latest submit --platform ios --profile production
```

Then use App Store Connect → TestFlight to invite internal testers or external testers after Apple's review requirements are met. A physical iPhone cannot install an unsigned simulator build.

## Android production Play Store bundle
```bash
npx eas-cli@latest build --platform android --profile production
```
This produces an Android App Bundle (`.aab`) for Google Play. For direct sideloading, use the preview APK instead.

## Build both production platforms
After EAS and Apple credentials are configured:
```bash
npx eas-cli@latest build --platform all --profile production
```

## Important notes
- No `.env` file is included in this clean build package; the two `EXPO_PUBLIC_*` values are configured in `eas.json` for EAS cloud builds. For local development, copy `.env.example` to `.env` and fill the same public Supabase URL and publishable key.
- Never add `SUPABASE_SERVICE_ROLE_KEY` or other server secrets to Expo app variables. Keep those only in Supabase Edge Function secrets.
- `node_modules`, `.expo` device state and Supabase CLI `.temp` files were excluded; run `npm ci`.
- The source project was inspected and has the Service Amount and payment RPC code. This package has not been compiled by EAS yet; actual APK/IPA artifacts require your Expo account, and iOS physical-device distribution additionally requires Apple signing credentials.
