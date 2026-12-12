# SPEC — 智慧低碳外送路徑規劃與碳排放動態估算系統

> This file is the build specification for agy. Implement exactly what it says.
> Do NOT invent different business logic, do NOT change class/package names,
> do NOT add a framework. Plain HTML/JS frontend, Node + Express 5 backend,
> SQLite database (single file `data/app.db`, gitignored).

## 0. Project facts (do not change)
- Tamkang University, SA final project, Group 12, deadline 2027-01-06 12:00.
- System name: 智慧低碳外送路徑規劃與碳排放動態估算系統
- All orders are SIMULATED (SimulatedOrder). Never claim real Foodpanda/Uber Eats data.
- No contribution percentages / no division of labour anywhere in code, README or UI.
- No real secrets. Test accounts are demo-only: admin / admin123 (admin role),
  demo / demo123 (general user role). Document them in README only.
- Repo will be `lowcarbon-delivery-system` under GitHub account `413631622-tku`.
  Do NOT push, do NOT create the remote repo, do NOT touch accounts iluvyujin / ethan1012.

## 1. Tech stack
- Node.js 24, Express 5, plain HTML/CSS/JS frontend in `public/`, no frontend framework.
- SQLite via `better-sqlite3` if it installs cleanly, otherwise Node's built-in
  `node:sqlite`. Whichever you pick, `npm install && npm run seed && npm start`
  must work on a clean checkout with no extra setup. Port from `PORT` env or 3000.
- Leaflet + OpenStreetMap (CDN) for the map. No map API key.
- Passwords: hash with Node `crypto.scrypt` + per-user salt. Never store plaintext.
- Session: `express-session` with secret from `.env` (`SESSION_SECRET`, default
  in `.env.example` is a placeholder like `change-me-in-production`).

## 2. Architecture — must map 1:1 to the midterm design (4 packages, 9 classes)
```
src/
  app.js                  Express app, mounts routes, serves public/
  db.js                   SQLite open + schema init (CREATE TABLE IF NOT EXISTS)
  seed.js                 Seed script (see §5). Run: npm run seed
  models/                 dispatch.domain + carbon.domain entities (plain data access)
    SimulatedOrder.js  DeliveryDriver.js  RoadNetworkMatrix.js  DeliveryRoute.js
    CarbonFactor.js    CarbonEstimate.js  ESGReport.js    User.js
  services/               Application Layer — the two control classes
    RouteOptimizer.js     CarbonCalculator.js
  routes/
    auth.js  orders.js  drivers.js  routes.js  carbon.js  esg.js
public/
  index.html  login.html  app.js  style.css
```
- `routing.optimization` = `services/RouteOptimizer.js` (only control class there).
- `carbon.analytics` = `services/CarbonCalculator.js` (only control class there).
- `dispatch.domain` = models SimulatedOrder, DeliveryDriver, RoadNetworkMatrix, DeliveryRoute.
- `carbon.domain` = models CarbonFactor, CarbonEstimate, ESGReport.
- RouteOptimizer must NOT import CarbonCalculator and vice versa (decoupled, as designed;
  the UI calls CarbonCalculator after getting routes back — DispatchUI boundary).

## 3. Database schema (SQLite; keep column names identical so the ERD in the report matches)
```sql
users(id INTEGER PK, username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL,
      salt TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('admin','user')),
      created_at TEXT NOT NULL)
simulated_orders(id INTEGER PK, order_no TEXT UNIQUE NOT NULL, store_name TEXT NOT NULL,
  store_lat REAL NOT NULL, store_lng REAL NOT NULL,
  recipient_name TEXT NOT NULL, recipient_lat REAL NOT NULL, recipient_lng REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','assigned','delivered','cancelled')),
  created_at TEXT NOT NULL)
delivery_drivers(id INTEGER PK, name TEXT NOT NULL, phone TEXT, vehicle TEXT,
  current_lat REAL, current_lng REAL,
  status TEXT NOT NULL DEFAULT 'available' CHECK(status IN ('available','busy','offline')),
  created_at TEXT NOT NULL)
road_network_matrix(id INTEGER PK, from_lat REAL NOT NULL, from_lng REAL NOT NULL,
  to_lat REAL NOT NULL, to_lng REAL NOT NULL,
  distance_km REAL NOT NULL, duration_min REAL NOT NULL, created_at TEXT NOT NULL)
delivery_routes(id INTEGER PK, route_no TEXT UNIQUE NOT NULL,
  driver_id INTEGER REFERENCES delivery_drivers(id),
  stop_order TEXT NOT NULL,              -- JSON array of order ids in visit order
  total_distance_km REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','confirmed','cancelled')),
  created_at TEXT NOT NULL)
carbon_factors(id INTEGER PK, name TEXT NOT NULL, factor_value REAL NOT NULL,
  unit TEXT NOT NULL, source TEXT NOT NULL, effective_date TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL)
carbon_estimates(id INTEGER PK, route_id INTEGER UNIQUE NOT NULL REFERENCES delivery_routes(id),
  fuel_used_l REAL NOT NULL, baseline_emission_kg REAL NOT NULL,
  estimated_emission_kg REAL NOT NULL, reduction_kg REAL NOT NULL,
  reduction_rate REAL NOT NULL, created_at TEXT NOT NULL, deleted_at TEXT)
esg_reports(id INTEGER PK, report_no TEXT UNIQUE NOT NULL, total_orders INTEGER NOT NULL,
  total_distance_km REAL NOT NULL, total_emission_kg REAL NOT NULL,
  total_reduction_kg REAL NOT NULL, saved_distance_km REAL NOT NULL,
  period_start TEXT, period_end TEXT, created_at TEXT NOT NULL, deleted_at TEXT)
```
- Carbon tables: NO physical delete. DELETE endpoints for carbon_estimates / esg_reports
  must only set `deleted_at` (soft delete). Orders/drivers/routes may be hard-deleted
  only if they have no carbon estimate attached; otherwise reject with 400.
- Seed the two demo users (admin/admin123 admin, demo/demo123 user) on first init.

## 4. Core logic (exact — do not redesign)
### 4.1 RouteOptimizer (`services/RouteOptimizer.js`)
- `validateOrderBatch(orders)`: reject with a clear error unless orders.length >= 5
  AND every order has numeric store_lat/store_lng/recipient_lat/recipient_lng.
  Error message must say 至少 5 筆訂單 and which order is missing coordinates.
- Distance: haversine km between two lat/lng points, used for ORDERING (nearest by
  full leg cost cur -> store -> recipient) and cached in `road_network_matrix`.
  Final route distance/geometry come from OSRM (FOSSGIS server
  routing.openstreetmap.de, routed-bike profile, no API key, 5 s timeout):
  delivery is by motorcycle, which cannot use highways/expressways
  （高速公路／快速道路）, so the bike profile is used as a motorcycle-route
  approximation avoiding highways/expressways and using surface roads
  （機車路線，避開高速公路與快速道路，走平面道路）; it is NOT a true
  motorcycle profile (may use alleys/bike shortcuts, may avoid some major
  surface roads scooters can use). One call through the ordered stops; on
  any failure fall back to
  the haversine total + straight polyline and flag `road_following: false`.
  Cache OSRM leg distances in `road_network_matrix` as well.
- `calculateOptimalRoutes(orders, driverId)`: nearest-neighbour multi-point bundled
  shortest route. Start at the first store, repeatedly visit the unvisited order
  with the lowest full leg cost (cur -> store -> recipient), in visit order. Return
  `{ route_no, driver_id, stop_order: [order ids in order], total_distance_km, stops: [...],
  geometry: [[lat, lng], ...], road_following: true/false, duration_min }`
  and INSERT a `delivery_routes` row with status `draft`. State this is a
  nearest-neighbour TSP heuristic in README and in the API response field `algorithm`.
- Confirming a route moves its pending orders to `assigned`; cancelling a confirmed
  route moves its still-`assigned` orders back to `pending` (so a batch cannot be
  planned twice).
- `applyFallbackClustering(orders, driverId)`: if the route computation takes > 5 seconds
  OR orders.length > 12 (complexity guard — document it), split orders into groups of
  max 3, solve each group with calculateOptimalRoutes, return the grouped routes and
  `fallback: true, reason` in the response. Add a query/body flag `force_fallback: true`
  so the fallback path can be demonstrated/tested without waiting 5s.
- Route status operations: confirm a draft route (draft -> confirmed); cancel a
  confirmed route returns it to draft (取消轉為草稿，per the midterm design);
  cancel a draft route sets status `cancelled`. Cancelling a confirmed route
  returns its still-`assigned` orders to `pending`.

### 4.2 CarbonCalculator (`services/CarbonCalculator.js`)
- `estimateRouteEmission(route, factor)`: read the ACTIVE CarbonFactor row.
  - `emission_kg = total_distance_km * 0.078` (kgCO2e/km)
  - `fuel_used_l = total_distance_km / 52` (km/L)
  - Baseline (unbundled): each order delivered on its OWN round trip from the
    route origin (first order's store): origin->store->recipient->origin, summed
    over orders, × 0.078. `reduction_kg = baseline - emission`,
    `reduction_rate = reduction/baseline`. (Reviewer fix 2026-12-11: the spec's
    original "sum of direct legs" baseline could never be beaten by a bundled
    route, so every estimate showed negative reduction. The midterm doc does
    not define the baseline formula; round-trip-per-order is the standard
    comparison and is documented in CarbonCalculator.js and README.)
    Baseline distances use the same OSRM motorcycle-route approximation
    (one call per order; avoids highways/expressways, surface roads), falling
    back to haversine per order — same unit as the route distance.
  - UC-04 auto-estimate (Part 6): planning returns a non-persisted
    `carbon_preview` per route (same calculation); confirming a route
    automatically stores the estimate. Manual estimate remains for
    re-estimate after soft-delete. Only `confirmed` routes can be
    manually estimated (draft returns 400). Dashboard/ESG/recent count
    confirmed routes' estimates only.
  - INSERT one `carbon_estimates` row per route (1-to-1 with delivery_routes).
    If one already exists for the route, return the existing row (do not duplicate).
- CarbonFactor seed rows (configured factors — label the source exactly as below):
  1. name `燃油機車每公里碳排係數`, value 0.078, unit `kgCO2e/km`,
     source `環境部《淨零綠生活行動指引》運具每人每公里排放量（燃油機車）`,
     effective_date `2023-04-01`.
  2. name `噴射引擎機車平均油耗`, value 52, unit `km/L`,
     source `環境部 機車第五期排放標準 標準行車型態測試（噴射引擎機車每公升汽油可行駛52公里）`,
     effective_date `2009-01-08`.
  - README must say these two factors come from different 環境部 publications and
    are NOT derived from each other; they are configurable in the CarbonFactor table.
- `generateESGReport()`: count non-cancelled simulated_orders. If total < 500,
  return `{ ok:false, error:'累計模擬訂單未達 500 筆', total_orders }` with HTTP 400.
  If >= 500, aggregate all carbon_estimates (non-deleted) + routes and INSERT an
  `esg_reports` row: total_orders, total_distance_km, total_emission_kg,
  total_reduction_kg, total_fuel_saved_l (= saved_distance_km / 52),
  saved_distance_km (= baseline total distance - optimised total
  distance, summed from estimates via their routes), report_no `ESG-YYYYMMDD-###`.
  Return the report. If the would-be aggregates are identical to the latest
  report (no new estimate since it), refuse with 409 instead of minting a
  duplicate. Dashboard: total_distance_km sums ALL non-cancelled routes;
  total_emission_kg / total_reduction_kg sum estimated routes only.

## 5. Seed data (`src/seed.js`, `npm run seed`)
- Deterministic-ish: seeded RNG (mulberry32, seed 413631622) so re-running gives the same data.
- 500 simulated orders: store_name `模擬店家 N`, recipient `模擬收件人 N`,
  store lat/lng random in one of three flat urban Taipei rectangles only
  (mountain/park fix 2026-12-11, AUDIT.md Part 4): Zhongshan/Datong
  lat 25.045-25.068, lng 121.512-121.535; Songshan/Zhongxiao
  lat 25.040-25.058, lng 121.540-121.570; Da'an/Xinyi
  lat 25.035-25.050, lng 121.530-121.565. The previous single rectangle
  (25.03-25.10, 121.50-121.58) included Yuanshan/Jiantan Mountain green
  where OSRM cannot route to the point. Each recipient is placed within
  ~1.5 km of its own store and clamped into the store's own rectangle.
  Statuses: mostly `delivered`, some `pending`/`assigned`.
- 5 drivers: names 模擬外送員 A–E, vehicle `燃油機車`, current position in the same three urban rectangles,
  statuses available/busy.
- The 2 carbon factors from §4.2 and the 2 demo users.
- Seed is idempotent: running twice must not duplicate orders/users/factors
  (check by order_no / username / factor name first).
- Seed must NOT create any routes/estimates/reports by itself; those are created
  through the API/UI so the demo flow is visible.

## 6. API (JSON, all under /api; auth required except POST /api/auth/login and GET /)
- `POST /api/auth/login {username,password}` -> `{ok, user:{username, role}}`, session cookie.
  `POST /api/auth/logout`, `GET /api/auth/me` -> 401 if not logged in.
- Orders: `GET /api/orders`, `POST /api/orders` (validate lat/lng ranges:
  lat -90..90, lng -180..180), `GET /api/orders/:id`, `PUT /api/orders/:id`,
  `DELETE /api/orders/:id`.
- Drivers: `GET /api/drivers`, `POST /api/drivers`, `PUT /api/drivers/:id`, `DELETE /api/drivers/:id`.
- Factors: `GET /api/factors`, `POST /api/factors`, `PUT /api/factors/:id`,
  `DELETE /api/factors/:id` (soft-delete only, sets deleted_at — but factors have no
  deleted_at column: instead set is_active=0. Document this.)
- Routes: `POST /api/routes/plan {order_ids:[...], driver_id, force_fallback?}`
  -> validates batch (>=5), plans route(s), returns routes + algorithm + fallback flag.
  `GET /api/routes`, `GET /api/routes/:id`, `POST /api/routes/:id/confirm`
  (auto-stores estimate, driver -> busy), `POST /api/routes/:id/cancel`
  (confirmed -> draft, driver released if no other confirmed route;
  draft -> cancelled). `POST /api/routes/matrix {order_ids}` -> pairwise
  road-distance matrix for selected stops (max 12 stops, OSRM table
  service, haversine fallback labelled).
- Carbon: `POST /api/carbon/estimate {route_id}` -> estimate row.
  `GET /api/carbon/estimates` (exclude soft-deleted), `DELETE /api/carbon/estimates/:id`
  (soft delete only). `GET /api/carbon/dashboard` -> totals: total_orders,
  total_routes, total_distance_km, total_emission_kg, total_reduction_kg.
- ESG: `POST /api/esg/generate` -> 400 if <500 orders else report.
  `GET /api/esg/reports`, `GET /api/esg/reports/:id`, `DELETE /api/esg/reports/:id`
  (soft delete only).
- All errors: `{ok:false, error:'...'}` with proper HTTP status (400 validation, 401 auth, 404 not found).
- Admin-only: POST/PUT/DELETE on factors, POST /api/esg/generate.
  General user can do everything else. Return 403 for forbidden.

## 7. Frontend (`public/`)
- `login.html` (default page when not logged in; login form, demo-account quick-fill buttons).
- `index.html` single-page app after login, Traditional Chinese UI, sections/tabs:
  儀表板 (dashboard totals + recent estimates), 訂單管理 (table + add/edit form with
  lat/lng fields + a "填入隨機座標" button), 外送員 (table + add/edit form),
  路徑規劃 (pick >=5 pending orders via checkboxes + driver select + Plan button,
  show the route on a Leaflet map with numbered markers + polyline, show distance,
  fallback notice if triggered, auto carbon preview per route,
  確認派單/取消草稿/取消派單（轉草稿） buttons, "強制備援" checkbox,
  road-network matrix generate/view),
  碳排估算 (estimate button per route, estimates table), ESG 報告 (generate button,
  shows 500-order threshold progress, report list + detail incl. fuel saved),
  碳排係數 (factors table; admin create/edit form, general user read-only,
  no delete button).
- Every API call must show its result/error visibly on the page (no silent failures).
- Top bar shows logged-in user + role + logout. Footer note:
  「本系統所有訂單皆為模擬資料，非真實外送訂單。」

## 8. Required repo files
- `package.json` (scripts: `start: node src/app.js`, `seed: node src/seed.js`,
  `test: node tests/smoke.js`), `src/...`, `public/...`, `tests/smoke.js`
  (a Node smoke test that starts the server on a test port with a temp DB and checks:
  login works, <5 orders rejected, >=5 orders plan a route, carbon estimate works,
  ESG generate returns 400 before 500 orders — use a fresh empty DB for that check —
  and prints PASS/FAIL per check; exit non-zero on failure).
- `.gitignore`: `node_modules/`, `data/*.db`, `.env`, `*.log`.
- `.env.example`: `PORT=3000`, `SESSION_SECRET=change-me-in-production`, `DB_PATH=data/app.db`
  (no real passwords, no real secrets).
- `README.md` (Traditional Chinese): what the system is, simulated-data note,
  architecture mapping to the 4 packages / 9 classes + the 2 extra (User, DispatchUI),
  how to run (`npm install`, `npm run seed`, `npm start`, open http://localhost:3000),
  test accounts, API summary, the nearest-neighbour heuristic note, the fallback
  rule (>5s or >12 orders, max 3 per group), the carbon-factor sources (§4.2),
  the no-physical-delete rule, and Postgres/MySQL portability notes
  (SQLite types map to INTEGER/REAL/TEXT; `stop_order` JSON TEXT maps to JSON/JSONB;
  `is_active` INTEGER maps to BOOLEAN; autoincrement PK maps to SERIAL/AUTO_INCREMENT).
- `TEST_LOG.md`: leave a placeholder section; the reviewer will fill it with real test results.

## 9. Definition of done (check before you finish)
- `npm install` works cleanly from this folder.
- `npm run seed` creates 500 orders + 5 drivers + 2 factors + 2 users, idempotent.
- `npm start` serves the UI; login with admin/admin123 and demo/demo123 both work.
- `npm test` (smoke test) passes.
- No file contains a real password, API key or token. No `.env` file is created.
- No contribution percentages, no division of labour, no mention of other group members' names
  in the code/README (group is "第 12 組" only).
