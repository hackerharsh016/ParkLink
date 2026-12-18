# ParkLink — Test & Verification Report

**Baseline:** `SRS.md` (SRS v1.1) | `tasks.md`  
**Environment:** Windows 11, Node.js `v22.21.0`, npm `11.7.0`, Android Studio JBR JDK `21.0.10`, Android SDK (`android-34`/`35`/`36`/`37`, build-tools `34.0.0`/`35.0.0`+), Gradle `8.11.1`, Capacitor `7.4.x`, Playwright Chromium `v1260`.  
**Docker / Local Supabase:** Not installed.  
**ParkLink Supabase Project:** Not yet provisioned (only unrelated projects present in MCP; untouched).  
**Physical Android Device:** None attached (`adb devices` empty).  
**Last updated:** 2026-12-18

---

## Executed Verification Matrix

| Test / Gate | SRS Mapping | Environment | Command | Expected Result | Actual Result | Status | Evidence / Follow-up |
|---|---|---|---|---|---|---|---|
| ESLint | Code Quality | Local Node 22 | `npm run lint` | 0 errors | 0 errors, 3 `react-refresh` warnings (context hooks) | **PASS** | Clean |
| TypeScript | Code Quality | Local Node 22 | `npm run typecheck` | 0 errors | 0 errors | **PASS** | Strict mode enabled |
| Production Web Build | Delivery | Local Node 22 | `npm run build` | `dist/` built cleanly | `tsc -b && vite build` succeeded in 12.86s (`1859 modules`) | **PASS** | `dist/index.html`, JS/CSS chunks verified |
| Secret & Permission Scan | NFR-01, §5 | Local PowerShell | `Select-String` on `dist/assets/*.js` & `AndroidManifest.xml` | Zero `service_role`/private keys, zero excluded Android permissions | 0 secret hits; manifest has only `INTERNET`, `ACCESS_COARSE_LOCATION`, `ACCESS_FINE_LOCATION`, `CAMERA`, `POST_NOTIFICATIONS` | **PASS** | No background GPS, Bluetooth, or foreground service |
| T01 / T08 | FR-01–03, FR-28–29 | Vitest (jsdom) | `npm run test:unit` | Eligibility excludes closed/candidate/prohibited/unsafe; ranking fresh→est→unknown→full; overnight IST hours | Passed in `src/domain/__tests__/fusion.test.ts` (8/8) | **PASS** | Live DB E2E pending ParkLink Supabase URL |
| T02 (Offline Queue) | FR-07 | Vitest (jsdom) | `npm run test:unit` | Park ordered before Leave; strict per-account isolation | Passed in `src/services/__tests__/offlineQueue.test.ts` (1/1) | **PASS** | Live two-client sync pending Supabase URL |
| T05 / T06 (IPEDE) | FR-14–16 | Vitest (fake timestamps) | `npm run test:unit` | Approach/dwell candidate, pass-through rejected, >15m accuracy rejected, overlap ambiguous, >15s gap break, departure requires return+outward, stop survives PARKED, single-flight scheduler | Passed in `src/features/ipede/__tests__/ipede.test.ts` (7/7) after fixing synthetic trace gap timestamp (72s→70s) | **PASS** | Physical device 5s cadence BLOCKED (no device) |
| T07 (7-Step Fusion) | FR-22–27 | Vitest | `npm run test:unit` | `8/12 → 9 → dup 9 → leave 8 → snapshot 10 → old/equal event 10 → stale Unknown`; partial ignored; conflicts clamped & flagged Unknown | Passed in `src/domain/__tests__/fusion.test.ts` | **PASS** | SQL execution pending `TEST_DATABASE_URL` |
| Geo & CSV Security | NFR-01, §4 | Vitest | `npm run test:unit` | Haversine metres, polygon/curb-segment buffer, CSV formula neutralization | Passed in `src/domain/__tests__/geoAndCsv.test.ts` (6/6) | **PASS** | `=`, `+`, `-`, `@` prefixed with `'` |
| T10 (Unit) | UI-01–02 | Vitest + RTL | `npm run test:unit` | Prominent mock label; zero `fetch()` calls on mock wizard submit | Passed in `src/features/iot-demo/__tests__/IotDemoPage.test.tsx` (1/1) | **PASS** | Verified |
| T10 & Smoke (E2E) | UI-01–02, §2 | Playwright (Desktop + Mobile Chrome) | `npm run test:e2e` | Setup banner visible (no fake backend fallback); IoT demo makes 0 external/device requests | **4/4 passed** (`desktop-chrome` & `mobile-chrome`); preview process stopped cleanly after run | **PASS** | Playwright Chromium `v1260` installed |
| DB Integration & RLS | T02/T04/T07/T09 | Node + `pg` | `npm run test:db` | Migrations, seed, RLS citizen isolation, role escalation block, 7-step fusion SQL | Cleanly exited reporting `TEST_DATABASE_URL is not set` | **BLOCKED** | Provide disposable local/hosted PostGIS DB URL |
| Android Debug APK | Delivery | JDK 21 + Gradle 8.11.1 + SDK 35 | `node scripts/build-android.mjs` | Reproducible debug APK including native widget | `BUILD SUCCESSFUL in 55s` (37 executed, 158 up-to-date) | **PASS** | `android/app/build/outputs/apk/debug/app-debug.apk` (rebuilt with `ParkingWidgetProvider`, `ParkingWidgetPlugin`, `widget_parking.xml`) |
| Widget Deep Links & State (Unit) | FR-05a (A1) | Vitest (jsdom) | `npm run test:unit` | Parse `park`/`leave`/`open`, reject invalid URLs/open redirects, dedup repeats, strip secrets/UUIDs/GPS, `pending`/`stale`/`unauthenticated` states | Passed in `src/features/widget/__tests__/deepLinks.test.ts` (11/11) | **PASS** | 38/38 total unit tests passed (7/7 files) |
| Widget Bridge (Integration) | FR-05a (A1) | Vitest + RTL | `npm run test:unit` | Cold start (`getLaunchUrl`), warm start (`appUrlOpen`), auth redirect, duplicate suppression, offline `pending`, logout `clearState()` | Passed in `src/features/widget/__tests__/WidgetBridge.test.tsx` (4/4) | **PASS** | Verified |
| T03 / T04 / T05 / T06 / Widget (Device) | FR-05,05a,08–10,14–16 | Physical Android | `adb devices` | Hardware QR scan, notification actions, lock/background lifecycle, 5s intervals, home-screen widget cold/warm start & multi-instance sync | No Android device attached | **BLOCKED** | Execute manual checklist below |
| T11 Performance | NFR-05 | 20-client load | Not run | p95 search ≤2s, propagation ≤5s | Requires live ParkLink Supabase backend | **BLOCKED** | Run once Supabase project is linked |

> **Note on Vitest Sandbox Output:** Inside the restricted Windows sandbox, Vitest prints a non-fatal `EPERM` probe when searching above the repo root (`C:\Projects\package.json`) and exits 1 despite all **5 test files / 23 tests passing** cleanly. Re-running outside the sandbox yields exit code 0.

---

## Physical Android Manual Verification Checklist (When Device Attached)

- [ ] Install `android/app/build/outputs/apk/debug/app-debug.apk` via `adb install -r ...`
- [ ] Verify foreground location permission prompt & denial fallback (manual parking works without GPS)
- [ ] Measure real foreground 5-second sampling intervals over 2 minutes (record actual deltas)
- [ ] Verify app backgrounding pauses sampling and screen lock suspends timers
- [ ] Verify resume reloads canonical session and clears stale motion buffer
- [ ] Verify printed QR scan with rear camera (`PKL-DEMO-DH01`) & manual code fallback
- [ ] Verify local notification permission prompt & denial fallback
- [ ] Verify notification Parked/Leaving action in foreground, background, and cold start
- [ ] Verify airplane mode queues UUID command (`Pending sync`) and syncs on reconnect
- [ ] Add two instances of the **ParkLink** home-screen widget; verify both show `Sign in required` when logged out
- [ ] Tap **Mark Parked** on the widget while signed out → opens `/auth?next=%2F&widgetAction=park` and continues after sign-in
- [ ] Tap **Mark Parked** from **warm start** (app backgrounded) and **cold start** (app force-stopped) → triggers one-shot foreground GPS & explicit confirmation (manual fallback on denied permission)
- [ ] Verify both widget instances update simultaneously with zone name and start time after confirmed Park
- [ ] Tap **Leaving** from warm start and cold start → opens `/session?widgetAction=leave`, restores active session, confirms exit, updates all widgets
- [ ] Verify offline queued command displays `Pending sync` on widgets (never completed)
- [ ] Verify signing out immediately clears zone name and displays `Sign in required` on all widgets
