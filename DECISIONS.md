# ParkLink — Architectural & Technical Decisions Log

**Baseline:** `SRS.md` (SRS v1.1, 18 December 2026)  
**Design:** `design.md` (v1.1)  
**Rules:** `rules.md` (v1.1)  
**Backlog:** `tasks.md`  
**Last updated:** 2026-12-18

---

## 1. Phase 0 Inspection Findings

- Repository root contained only the 4 authoritative Markdown specifications: `SRS.md` (referred to as `srs.md` in prompt), `design.md`, `rules.md`, and `tasks.md`.
- Note on filename casing: Windows filesystem is case-insensitive; actual file on disk is `SRS.md`.
- No `.git` repository initialized yet (we will not destructively alter anything; user may run `git init` if desired).
- Environment inventory:
  - **Node.js:** `v22.21.0`
  - **npm:** `11.7.0`
  - **Docker:** Not installed (`supabase start` local stack requires Docker).
  - **Supabase CLI:** Installed globally (`C:\Users\LOQ\AppData\Roaming\npm\supabase.cmd`), telemetry write blocked inside sandbox.
  - **Supabase MCP:** Connected, lists only unrelated projects (`mealiez`, `Mealiez-Dev-1`, `Mealiez-Dev`). **Decision:** Never touch or modify unrelated Supabase projects. No ParkLink Supabase project exists yet; local migrations/seed/tests are authored for a clean ParkLink project, and creating a remote hosted project requires explicit user confirmation.
  - **PostgreSQL 18:** `psql.exe` installed locally at `C:\Program Files\PostgreSQL\18\bin\psql.exe`; PostGIS extension files are not installed in `PostgreSQL\18\share\extension`.
  - **Java:** Default `PATH` Java is OpenJDK `26.0.1`; **Android Studio JBR** provides JDK `21.0.10` (`C:\Program Files\Android\Android Studio\jbr`), which is compatible with modern Android Gradle Plugin / Capacitor Android builds.
  - **Android SDK:** `C:\Users\LOQ\AppData\Local\Android\Sdk` with platforms `android-34`, `android-36`, `android-36.1`, `android-37.0`, build-tools `35.0.0`, `36.0.0`, `36.1.0`, `37.0.0`, and `adb.exe`.
  - **Physical Android Devices:** None attached (`adb devices` returned empty list).

## 2. Document Conflicts & Scope Clarifications

| # | Observation | Resolution |
|---|---|---|
| C-01 | Prompt references `srs.md`; file on disk is `SRS.md`. | Same document (SRS v1.1, 18 Dec 2026). No functional conflict. |
| C-02 | `SRS.md` mentions both MapLibre and Leaflet; `design.md` prefers Leaflet. | Use **Leaflet** + `react-leaflet` with configurable OSM-compatible tile URL & attribution, plus lightweight polygon/curb-segment drawing controls (no unmaintained plugins). |
| C-03 | `SRS.md` FR-01–FR-34 omits FR-11–13 and FR-17–21. | Retired from v1.0. Strictly excluded — zero tables, endpoints, permissions, or UI for Bluetooth, negative crowdsourcing, visual crowdsourcing, mobile scanning, native widgets, background GPS, etc. |
| C-04 | `SRS.md` section 12 shows illustrative REST paths; `design.md` section 8 specifies Supabase SQL RPC equivalents. | Implement canonical transactional backend as PostgreSQL **RPC functions** (`supabase/migrations/`) called through a typed `services/` gateway. |
| C-05 | `SRS.md` mentions `citizen`, `operator`, `admin` roles. | Enforce server-managed `app_role` enum (`citizen`, `operator`, `admin`) in `public.profiles`. Never trust client `user_metadata` for roles. |
| C-06 | Local Docker is absent, and no ParkLink hosted Supabase project exists. | Author complete, production-style Supabase SQL migrations (`0001`–`0005`), RLS policies, PostGIS queries, RPC fusion engine, and `seed.sql`. Provide a **deterministic, in-memory/IndexedDB local Supabase-compatible database engine?** Wait: per `rules.md` §2 ("No fake APIs or fixture fallback masquerading as real backend"), the app connects strictly to configured Supabase (`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`). When unconfigured, UI displays an explicit Setup Required banner (never silently pretending to be a live backend). For DB integration tests (`npm run test:db`), support running SQL against a configured `DATABASE_URL` (disposable local Postgres/Supabase) and also test the exact fusion/domain invariants deterministically in Vitest. |

## 3. Technology & Dependency Decisions

- **Frontend:** React 19, TypeScript (strict mode), Vite 6, React Router 7, Tailwind CSS 4 (`@tailwindcss/vite`), TanStack Query 5, Zod 3, Lucide React icons.
- **Mapping:** Leaflet 1.9 + `@types/leaflet` (direct wrapper component for full React 19 compatibility, zero peer-dep breakage, clean interactive polygon/polyline vertex drawing for authority GIS editor).
- **QR:** `qrcode` (authority printable QR canvas/SVG/dataURL generation) + `html5-qrcode` (browser camera decoder) + `@capacitor-mlkit/barcode-scanning` (Wait: verify Capacitor major compatibility before adding so Gradle builds cleanly!).
- **Android / Capacitor:** Align all core plugins to the same major version (**Capacitor 7** — `@capacitor/core`, `@capacitor/cli`, `@capacitor/android`, `@capacitor/app`, `@capacitor/geolocation`, `@capacitor/local-notifications`, `@capacitor/preferences`). JDK 21 (`Android Studio JBR`) + SDK 35/36 is verified on this machine.
- **Offline queue & persistence:** IndexedDB wrapper (pure TS, no heavy dependency) with strict per-account (`userId`) namespace + `PreferencesAdapter` backed by `localStorage` (web) / `@capacitor/preferences` (Android).
- **Testing:** Vitest 3, React Testing Library + jsdom, Playwright (`@playwright/test`), `pg` for real DB integration tests when `TEST_DATABASE_URL` is provided.

## 4. Key Architectural Invariants

1. **Single React Codebase:** Citizen routes (`/`, `/search`, `/zone/:id`, `/session`, `/history`, `/scan`, `/settings`, `/auth`) and authority routes (`/authority`, `/authority/zones`, `/authority/observations`, `/authority/analytics`, `/authority/notices`, `/authority/audit`, `/authority/iot`).
2. **Server-Authoritative Fusion:** Clients never write `zone_state`, `snapshots`, `audit_log`, `command_receipts`, or `profiles.role`. All parking events pass through `park_command` / `leave_command` RPCs with UUID idempotency, payload fingerprinting, row-level locking, and atomic recomputation.
3. **Unknown Baseline Rule:** No valid whole-zone baseline or invalid/missing class capacity → `estimated_count = null`, `availability = null`, displayed as **Unknown**.
4. **Freshness Aging:** Fresh `<= 5 min`, Estimated `> 5 to <= 15 min`, Stale `> 15 min` (measured strictly from `baseline.observed_at`, NEVER reset by app arrival/departure events).
5. **IPEDE Foreground Discrete Sampling:** Triggered only after explicit opt-in consent. Single in-flight `getCurrentPosition` loop targeting 5 s interval while visible/active. Bounded local buffer (max 40 fixes). No background tracking service, no continuous route upload, no auto-confirmation.
6. **CSV Formula Neutralization:** Any exported cell starting with `=`, `+`, `-`, `@`, `\t`, or `\r` is prefixed with `'` inside proper RFC 4180 quoting.
7. **IoT Demo Isolation:** `/authority/iot` uses purely local React state + static fixture array. Prominent banner `"Demo UI — integration not connected"` on every view/modal. Zero network calls, zero credential persistence, zero backend tables.
8. **Demo Data Labeling:** Seeded zones for Sitabuldi, Dharampeth, and Sadar carry `is_demo = true` and render clear `"Demo data"` badges. They are never presented as official Nagpur municipal parking approvals or live occupancy.
9. **Locales / i18n Readiness:** Centralize UI strings in `src/domain/strings.ts` (English baseline, ready for Marathi/Hindi extension).

## 5. Open / Pending User-Supplied Decisions

- Hosted ParkLink Supabase project URL & publishable key (and permission to run migrations/seed there).
- Physical Android device for hardware validation of 5 s sampling cadence, lock/background lifecycle, camera QR scan, local notification actions, and **home-screen widget cold/warm-start flows**.
- Optional licensed tile/geocoding provider keys (default uses OSM tile URL configurable via `VITE_MAP_TILE_URL`).
- Official municipal parking zone boundaries, legal references, and verified capacities for any real field pilot.

---

## 6. Amendment A1 — Native Android Home-Screen Parking Widget (2026-12-19)

- **Scope amendment:** User explicitly amended SRS v1.1 to include a lightweight native Android home-screen parking widget while keeping **all other excluded features** (Bluetooth, negative/visual crowdsourcing, mobile scanners, background GPS, foreground services, native activity recognition, live IoT/CCTV, MQTT, NFC, reservations, payments, enforcement, trained forecasting, iOS) strictly excluded.
- **Language & API:** Implemented in **Java** (`RemoteViews` + `AppWidgetProvider` + custom Capacitor 7 `ParkingWidgetPlugin`) to match the existing `MainActivity.java` without introducing Kotlin/Compose/Glance build overhead.
- **Interaction channel only:** Buttons use **immutable `PendingIntent`s** (`FLAG_UPDATE_CURRENT | FLAG_IMMUTABLE`) launching deep links (`parklink://widget/park`, `parklink://widget/leave`, `parklink://widget/open`). Zero duplicated parking logic in Java; zero direct occupancy writes; `source` remains `'manual'` and `channel` remains `'app'` on existing RPCs so no database migration changes are required.
- **Security & privacy:** `SharedPreferences` (`parklink_widget_state`, `MODE_PRIVATE`) stores only non-sensitive display strings (`status`, `zone_name`, `zone_code`, `started_at_label`, `updated_at_label`, `updated_at_ms`, `subtitle`, `pending_count`). Never stores auth tokens, Supabase keys, service-role keys, session/user UUIDs, or raw GPS coordinates. Deep links never prove authentication or authorization; unauthenticated taps route through `/auth?next=...&widgetAction=...`, and logout clears widget state immediately.
- **Multi-instance & freshness:** `ParkingWidgetProvider.updateAllWidgets(context)` refreshes all installed widget IDs via `AppWidgetManager.getAppWidgetIds(...)`. Offline queued actions display as `Pending sync` (never completed); cached parked state older than 15 minutes renders as `Stale status — verify`.
- **No new permissions:** `AndroidManifest.xml` adds only the `parklink://widget` deep-link `<intent-filter>` and `<receiver android:name=".ParkingWidgetProvider">`. Zero background location, Bluetooth, or foreground service permissions added.

---

## 7. Bug Fix: `function digest(text, unknown) does not exist` & Widget Sync (2026-12-19)

- **Root cause:** In Supabase PostgreSQL, `pgcrypto` and `postgis` live in the `extensions` schema. Our `SECURITY DEFINER` RPCs pinned `set search_path = public`, causing `digest(..., 'sha256')` in `park_command`, `leave_command`, and `hash_qr_token` (and potentially `gen_random_bytes(8)` in `generate_qr_token` and PostGIS `ST_*`) to fail. Because `park_command` rolled back, no active session was created, leaving the home-screen widget unchanged.
- **SQL fix:** Replaced `digest(text, 'sha256')` with PostgreSQL built-in `sha256(convert_to(text, 'UTF8'))` (byte-for-byte identical SHA-256 hex digest, zero `pgcrypto` schema dependency) and added `extensions` to `search_path` (`public, extensions`) across all affected RPCs. Updated `0003_fusion_and_commands.sql` and `0004_discovery_and_authority_rpc.sql` for fresh installs and added idempotent patch migration `supabase/migrations/0005_fix_pgcrypto_search_path.sql` for already-deployed Supabase databases.
- **Android widget fix:** Updated `ParkingWidgetPlugin.java` to parse JSON `Number` types (`Long`/`Integer`/`Double`) for `updatedAtMs` (Capacitor 7's `PluginCall.getLong` silently falls back if JSON arrives as non-`Long`) and to use `getContext().getApplicationContext()` when updating all installed widget instances.
