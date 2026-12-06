DPF CARE — BRANDING IMPLEMENTATION

Included
--------
- App.tsx: based on the latest DPF Care User Management (No Email) version.
- assets/dpf-pro-clean-logo.png: approved first/full business logo. Used in the app header and branded loading screen.
- assets/dpf-app-icon.png: approved second/dark-blue DPF filter icon for the launcher.
- app.json.branding-fragment.json: Expo config keys to merge into your existing app.json.

What changed in App.tsx
-----------------------
1. Replaced the text-only DPF header mark with the full business logo.
2. Replaced the plain loading state with a branded navy splash/loading screen showing the full business logo, spinner, DPF CARE title, and subtitle.
3. Existing screens, user management, Supabase logic, inspection flows, and customer approval functionality were otherwise retained.

Apply to your Expo project
--------------------------
1. Back up your current App.tsx and app.json.
2. Copy this App.tsx to the project root, replacing the existing App.tsx.
3. Copy the included assets/ folder into your project root (merge with any existing assets; do not delete unrelated assets).
4. Open app.json and MERGE the settings from app.json.branding-fragment.json into the existing top-level expo object. Do not replace your full app.json. Preserve existing name, slug, scheme, plugins, bundle identifiers, and other settings. If expo.android already exists, merge adaptiveIcon into it.
5. Restart Metro with: npx expo start -c
6. To update the installed launcher icon and native OS splash screen, rebuild/reinstall the native app after changing app.json (for example, with your existing EAS or local native build workflow). A Metro reload alone does not update native icon/splash assets.

Branding choices
----------------
- Full business logo (first design): app header, in-app loading screen, and native splash image.
- Dark-blue icon (second design): iOS/Android launcher icon and Android adaptive icon.

Note
----
The in-app loading screen is implemented in App.tsx. The native OS splash and launcher icon are configured by the app.json fragment and require a native rebuild.
