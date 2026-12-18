# ParkLink — Hybrid Parking Intelligence System

**Junction 2027 Working Prototype | Baseline: SRS v1.1 (18 December 2026)**

ParkLink addresses **Hidden Parking in Nagpur's Side Lanes** (Sitabuldi, Dharampeth, and Sadar) using a single React + TypeScript + Vite web codebase (packaged for Android with Capacitor) backed by Supabase (PostgreSQL + PostGIS + RLS + transactional RPC + Realtime).

> **Important Prototype Disclaimer:** Seeded zones and baseline counts for Sitabuldi, Dharampeth, and Sadar are explicitly labeled **Demo data**. They are not official municipal parking approvals or live Nagpur occupancy. Availability is always presented as a partial-coverage estimate or **Unknown** — never a guaranteed or reserved spot.

---

## Architecture

- **Frontend (Single Codebase):** React 19, TypeScript (strict), Vite 6, React Router 7, Tailwind CSS 4, TanStack Query 5, Zod 3, Leaflet 1.9.
- **Citizen Routes:** `/`, `/search`, `/zone/:id`, `/session`, `/history`, `/scan`, `/settings`, `/auth`
- **Authority Routes (Role-Gated):** `/authority`, `/authority/zones`, `/authority/observations`, `/authority/analytics`, `/authority/notices`, `/authority/audit`, `/authority/iot` (frontend-only mock UI)
- **Platform Adapters (`src/platform/`):** Consistent interfaces over browser APIs and Capacitor 7 plugins (`@capacitor/geolocation`, `@capacitor/app`, `@capacitor/local-notifications`, `@capacitor/preferences`).
- **Backend (`supabase/`):** PostgreSQL + PostGIS, Row Level Security (deny by default), SHA-256 hashed QR tokens, atomic SQL RPC Parking Data Fusion Engine (`park_command`, `leave_command`, `record_snapshot`, `recompute_zone_state`), append-only `audit_log`, Realtime publication (`zone_state`, `notices`).
- **Offline Queue (`src/services/offlineQueue.ts`):** Durable IndexedDB queue isolated per `userId`, preserving UUID and `observedAt`, ordering `park` before `leave`.

### Strictly Excluded from SRS v1.1 (Amendment A1)

No Vehicle Bluetooth detection, negative crowdsourcing, opportunistic visual crowdsourcing, image/object detection (YOLO/OpenCV), mobile parking scanners, live CCTV/Wi-Fi camera integration, MQTT infrastructure, physical IoT telemetry, continuous background GPS tracking, native foreground services, native activity recognition, NFC, reservations, payments, enforcement, trained forecasting models, or iOS builds.

### Native Android Home-Screen Widget (SRS v1.1 Amendment A1)

A lightweight Java `AppWidgetProvider` + `RemoteViews` home-screen widget provides quick access to **Mark Parked**, **Leaving**, current parking status, zone name, start/updated time, and `Pending sync` / `Stale` / `Sign in required` states:

- **Deep links (immutable `PendingIntent`s):** `parklink://widget/park`, `parklink://widget/leave`, `parklink://widget/open` handled in React by `WidgetBridge` (`App.getLaunchUrl()` for cold start and `appUrlOpen` for warm start).
- **Custom Capacitor plugin:** `ParkingWidget` (`syncState`, `clearState`, `getState`) stores **only non-sensitive presentation strings** in private Android `SharedPreferences` and refreshes **all installed widget instances** on confirmed session changes and logout.
- **No duplicated logic / no secrets:** Deep links never prove auth/authorization and never mutate occupancy directly. Unauthenticated taps redirect to `/auth` preserving the intended action; `Mark Parked` performs one-shot foreground geolocation (manual fallback if denied) and requires explicit confirmation; `Leaving` restores and validates the active session before confirming departure.

**Installing & Testing the Widget on Android:**
1. Build and install the debug APK: `npm run android:build`, then `adb install -r android/app/build/outputs/apk/debug/app-debug.apk`.
2. Long-press the Android home screen → **Widgets** → **ParkLink** → drag one or more widget instances onto the home screen.
3. Verify unauthenticated state (`Sign in required`), tap **Mark Parked** to confirm sign-in redirect, sign in, and confirm all widget instances update.
4. Test **warm start** (app in background) and **cold start** (swipe app away / force stop) for both **Mark Parked** and **Leaving**.
5. Test offline mode (shows `Pending sync`, never completed), logout (clears zone name immediately to `Sign in required`), and deep links via ADB:
   ```bash
   adb shell am start -W -a android.intent.action.VIEW -d "parklink://widget/park" in.junction2027.parklink
   adb shell am start -W -a android.intent.action.VIEW -d "parklink://widget/leave" in.junction2027.parklink
   ```

---

## Prerequisites

- **Node.js** 20+ (verified on `v22.21.0`) and **npm** 10+ (verified on `11.7.0`)
- **Supabase** project (or local Supabase CLI + Docker) with PostGIS enabled
- **Android Builds (Optional):** JDK 21 (e.g., Android Studio JBR), Android SDK (`android-34+`, build-tools `35.0.0+`), Gradle (via `android/gradlew.bat`)

---

## Environment Setup

1. Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
2. Set your Supabase **project URL** and **publishable/anon key**:
   ```env
   VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_PUBLISHABLE_KEY
   ```
   **NEVER** place a `service_role` key in `.env` or frontend/Android bundles.

3. Apply database migrations & demo seed on a **disposable/demo** ParkLink database:
   - Run `supabase/migrations/0001_schema.sql` through `0004_discovery_and_authority_rpc.sql` in order.
   - Run `supabase/seed.sql` to create clearly labeled demo zones (`DH-DEMO-01` capacity 12 / baseline 8, `DH-DEMO-02` Unknown baseline, `SB-DEMO-01`, `SB-DEMO-02` stale, `SD-DEMO-01`, plus internal candidate, prohibited, and closed fixtures).
   - Create test accounts in Supabase Auth, then promote one operator via SQL:
     ```sql
     UPDATE public.profiles SET role = 'operator' WHERE id = '<OPERATOR_AUTH_USER_UUID>';
     ```

---

## Commands

```bash
npm ci                # Install pinned dependencies
npm run dev           # Start Vite dev server (http://localhost:5173)
npm run lint          # Run ESLint (strict TypeScript, no any)
npm run typecheck     # Run tsc --noEmit
npm run test:unit     # Run Vitest unit & component tests
npm run test:db       # Run SQL RLS & fusion tests (requires TEST_DATABASE_URL)
npm run test:e2e      # Run Playwright E2E smoke tests
npm run build         # Production TypeScript + Vite build -> dist/
npm run cap:sync      # Build web bundle and sync into Capacitor android/
npm run android:build # Build debug APK using Android Studio JBR (JDK 21)
```

> **Note:** On Windows without `ANDROID_HOME` or `JAVA_HOME` configured globally, `scripts/build-android.mjs` automatically detects Android Studio's JBR (JDK 21) at `C:\Program Files\Android\Android Studio\jbr`.

---

## Demonstration Workflow (Junction 2027)

1. Open the **Authority Portal** (`/authority`) on a laptop — displays backend-derived zone counts across Sitabuldi, Dharampeth, and Sadar.
2. Open the **Citizen App** (`/`) on a mobile device / browser context. Search `Dharampeth` and observe `DH-DEMO-01` (`~4 / 12 est. free`, fresh baseline `8/12`). Closed, candidate, and prohibited zones are excluded.
3. Toggle **Start Assistance** after opt-in consent to begin discrete foreground geolocation checks (~5 s target while active).
4. Open **Scan QR** (`/scan`), scan the printed QR or enter `PKL-DEMO-DH01`, confirm **Mark Parked**.
5. Second connected device and Authority Dashboard update via Realtime to **9 / 12** estimated occupied.
6. Repeat the same command or submit a matching IPEDE candidate — deduplication keeps occupancy at **9**.
7. Confirm **Leaving** via the large CTA or notification action — occupancy returns to **8**.
8. Authority enters a new verified whole-zone snapshot (e.g., **10**) in `/authority/observations` — older events predating the snapshot do not overwrite **10**.
9. Authority closes the zone in `/authority/zones` — it immediately disappears from citizen recommendations.
10. Open `/authority/iot` — explicitly labeled **“Demo UI — integration not connected”**, performs zero network calls and persists no credentials.

---

## Known Limitations

- Discrete 5-second geolocation sampling runs **only while the app is foregrounded and active**. Android may throttle timers when backgrounded or screen-locked; ParkLink pauses sampling and reloads canonical session state on resume without closing parked sessions.
- Physical-device validation (real 5 s cadence, lock/background lifecycle, camera QR scan, cold-start notification actions) requires an attached Android phone and is tracked honestly in `TEST_REPORT.md`.
- Without a recent verified whole-zone authority snapshot, total occupancy is reported as **Unknown** because non-app vehicles are invisible in the reduced SRS v1.1 scope.
