'use strict';
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PORT = 3900 + Math.floor(Math.random() * 90);
const base = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lcds-'));
const root = path.join(__dirname, '..');
let failed = 0, cookie = '';

function check(name, cond, extra = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${name}${cond ? '' : ' ' + extra}`);
  if (!cond) failed++;
}
async function call(method, url, body, ck = cookie) {
  const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...(ck ? { cookie: ck } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie');
  return { status: r.status, json: await r.json().catch(() => ({})), cookie: sc ? sc.split(';')[0] : null };
}
async function waitUp(srv) {
  for (let i = 0; i < 50; i++) {
    if (srv.exitCode !== null) throw new Error('server exited early');
    try { await fetch(base + '/'); return; } catch (_) { await new Promise((r) => setTimeout(r, 200)); }
  }
  throw new Error('server did not start');
}

(async () => {
  const srv = spawn(process.execPath, ['src/app.js'], { cwd: root, stdio: 'inherit',
    env: { ...process.env, PORT: String(PORT), DB_PATH: path.join(tmp, 'test.db'), SESSION_SECRET: 'test-secret' } });
  try {
    await waitUp(srv);
    let r = await call('GET', '/api/orders', null, '');
    check('unauthenticated API returns 401', r.status === 401);
    r = await call('POST', '/api/auth/login', { username: 'admin', password: 'wrong' }, '');
    check('wrong password rejected (401)', r.status === 401);
    r = await call('POST', '/api/auth/login', { username: 'demo', password: 'demo123' }, '');
    check('demo login works (role user)', r.status === 200 && r.json.user?.role === 'user');
    const demoCookie = r.cookie;
    r = await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' }, '');
    check('admin login works (role admin)', r.status === 200 && r.json.user?.role === 'admin' && !!r.cookie);
    cookie = r.cookie;
    r = await call('GET', '/api/auth/me');
    check('GET /api/auth/me returns user', r.status === 200 && r.json.user?.username === 'admin');

    // orders (12: batch A for the main route, batch B for fallback — the
    // duplicate guard (P0-3) forbids planning the same set twice)
    const ids = [];
    for (let i = 0; i < 12; i++) {
      r = await call('POST', '/api/orders', { store_name: `店${i}`, store_lat: 25.1 + i * 0.01, store_lng: 121.45 + i * 0.005,
        recipient_name: `客${i}`, recipient_lat: 25.12 + i * 0.013, recipient_lng: 121.47 + i * 0.004 });
      ids.push(r.json.order?.id);
    }
    check('create 12 orders', ids.every(Boolean));
    r = await call('POST', '/api/orders', { store_name: 'x', store_lat: 200, store_lng: 0, recipient_name: 'y', recipient_lat: 0, recipient_lng: 0 });
    check('invalid latitude rejected (400)', r.status === 400);

    r = await call('POST', '/api/routes/plan', { order_ids: ids.slice(0, 4) });
    check('<5 orders rejected with 至少 5 筆訂單', r.status === 400 && /至少 5 筆訂單/.test(r.json.error || ''), JSON.stringify(r.json));
    r = await call('POST', '/api/routes/plan', { order_ids: ids.slice(0, 6) });
    const route = r.json.routes?.[0];
    check('>=5 orders plan a route', r.status === 200 && route && route.stop_order.length === 6 && r.json.fallback === false && /nearest/.test(r.json.algorithm), JSON.stringify(r.json).slice(0, 200));
    check('plan response carries stored geometry + road flag', Array.isArray(route.geometry) && route.geometry.length > 2 && typeof route.road_following === 'boolean', `geom=${route.geometry?.length}`);
    // UC-04 (Part 6): plan auto-computes a carbon preview, shown before
    // confirm, but a draft must not pollute dashboard totals.
    check('plan returns auto carbon preview (emission = km x 0.078)',
      !!route.carbon_preview && route.carbon_preview.preview === true
      && Math.abs(route.carbon_preview.estimated_emission_kg - route.total_distance_km * 0.078) < 1e-4
      && Math.abs(route.carbon_preview.fuel_used_l - route.total_distance_km / 52) < 1e-4
      && route.carbon_preview.baseline_emission_kg > 0,
      JSON.stringify(route.carbon_preview));
    r = await call('GET', '/api/carbon/dashboard');
    check('draft preview does not pollute dashboard totals',
      r.json.total_routes === 0 && r.json.total_emission_kg === 0 && r.json.total_distance_km === 0,
      JSON.stringify(r.json));
    r = await call('GET', '/api/carbon/estimates');
    check('draft preview is not persisted as an estimate', r.json.estimates.length === 0, JSON.stringify(r.json));
    // UC-01 RoadNetworkMatrix view: pairwise distances for selected stops.
    r = await call('POST', '/api/routes/matrix', { order_ids: ids.slice(0, 5) });
    check('road network matrix returns 10x10 labelled distances',
      r.status === 200 && r.json.stops.length === 10 && r.json.distances_km.length === 10
      && r.json.distances_km.every((row) => row.length === 10)
      && r.json.distances_km[0][0] === 0 && (r.json.source === 'osrm' || r.json.source === 'haversine'),
      JSON.stringify(r.json).slice(0, 200));
    r = await call('POST', '/api/routes/matrix', { order_ids: ids.slice(0, 7) });
    check('road network matrix caps at 12 stops (400)', r.status === 400, JSON.stringify(r.json));
    r = await call('GET', '/api/routes/' + route.route_id);
    check('GET route returns the stored geometry (no re-plan)', r.status === 200 && JSON.stringify(r.json.geometry) === JSON.stringify(route.geometry) && r.json.road_following === route.road_following, JSON.stringify(r.json).slice(0, 200));
    r = await call('POST', '/api/routes/plan', { order_ids: ids.slice(0, 6) });
    check('planning the same order set twice is refused (409)', r.status === 409 && /已有相同訂單組合/.test(r.json.error || ''), JSON.stringify(r.json));
    r = await call('POST', '/api/routes/plan', { order_ids: ids.slice(6, 12), force_fallback: true });
    check('force_fallback splits into groups of <=3', r.json.fallback === true && r.json.routes.length === 2 && r.json.routes.every((x) => x.stop_order.length <= 3));
    check('fallback routes each carry a carbon preview',
      r.json.routes.every((x) => x.carbon_preview && Math.abs(x.carbon_preview.estimated_emission_kg - x.total_distance_km * 0.078) < 1e-4),
      JSON.stringify(r.json.routes.map((x) => x.carbon_preview)));
    const draftRoute = r.json.routes[0];
    r = await call('POST', '/api/carbon/estimate', { route_id: draftRoute.route_id });
    check('draft route cannot be estimated (400)', r.status === 400, JSON.stringify(r.json));

    // P1-7: driver location — driver far from the first store, so the
    // driver->store leg must be inside the route distance.
    const ids2 = [];
    for (let i = 0; i < 5; i++) {
      r = await call('POST', '/api/orders', { store_name: `店B${i}`, store_lat: 25.1 + i * 0.01, store_lng: 121.45 + i * 0.005,
        recipient_name: `客B${i}`, recipient_lat: 25.12 + i * 0.013, recipient_lng: 121.47 + i * 0.004 });
      ids2.push(r.json.order?.id);
    }
    r = await call('POST', '/api/drivers', { name: '測外送員', phone: '0900-000-099', vehicle: '燃油機車', current_lat: 25.03, current_lng: 121.5, status: 'available' });
    const driverId = r.json.driver?.id;
    check('create driver with a location', !!driverId, JSON.stringify(r.json));
    r = await call('POST', '/api/routes/plan', { order_ids: ids2, driver_id: driverId });
    const drvRoute = r.json.routes?.[0];
    check('driver leg is included in the route distance', r.status === 200 && drvRoute && drvRoute.driver_leg_km > 5 && drvRoute.total_distance_km > drvRoute.driver_leg_km,
      JSON.stringify(r.json).slice(0, 300));

    r = await call('POST', '/api/routes/' + route.route_id + '/confirm');
    check('confirm draft route', r.status === 200 && r.json.route.status === 'confirmed');
    check('confirm auto-creates the persisted estimate (UC-04)',
      !!r.json.estimate && Math.abs(r.json.estimate.estimated_emission_kg - route.total_distance_km * 0.078) < 1e-4,
      JSON.stringify(r.json).slice(0, 300));
    const autoEstId = r.json.estimate?.id;
    r = await call('GET', '/api/orders/' + ids[0]);
    check('confirmed route marks its orders assigned', r.json.order?.status === 'assigned', JSON.stringify(r.json));
    r = await call('POST', '/api/routes/' + route.route_id + '/cancel');
    check('cancel confirmed route returns it to draft (取消轉為草稿)', r.status === 200 && r.json.route.status === 'draft', JSON.stringify(r.json));
    r = await call('GET', '/api/orders/' + ids[0]);
    check('cancelled-back-to-draft route returns orders to pending', r.json.order?.status === 'pending', JSON.stringify(r.json));
    r = await call('GET', '/api/carbon/dashboard');
    check('cancel-to-draft excludes its estimate from dashboard',
      r.json.total_routes === 0 && r.json.total_emission_kg === 0, JSON.stringify(r.json));
    r = await call('GET', '/api/carbon/estimates');
    check('cancel-to-draft hides its estimate from the list', r.json.estimates.length === 0, JSON.stringify(r.json));
    r = await call('POST', '/api/routes/' + route.route_id + '/confirm');
    check('re-confirm draft route', r.status === 200 && r.json.route.status === 'confirmed');
    r = await call('DELETE', '/api/orders/' + ids[0]);
    check('order referenced by a route cannot be deleted (400)', r.status === 400, JSON.stringify(r.json));
    r = await call('POST', '/api/carbon/estimate', { route_id: route.route_id });
    const est = r.json.estimate;
    check('carbon estimate works', r.status === 200 && est && Math.abs(est.estimated_emission_kg - route.total_distance_km * 0.078) < 1e-4 && Math.abs(est.fuel_used_l - route.total_distance_km / 52) < 1e-4, JSON.stringify(r.json));
    r = await call('POST', '/api/carbon/estimate', { route_id: route.route_id });
    check('estimate is not duplicated', r.json.estimate?.id === est.id && est.id === autoEstId);
    // P0-1: dashboard numbers must add up over the SAME set (estimated,
    // non-cancelled routes): emission = distance x 0.078, and route count is
    // the count of that set (here exactly 1 estimated route so far).
    r = await call('GET', '/api/carbon/dashboard');
    check('dashboard totals add up (emission = distance x 0.078, same set)',
      r.status === 200 && r.json.total_routes === 1 && r.json.total_emission_kg > 0
      && Math.abs(r.json.total_emission_kg - r.json.total_distance_km * 0.078) < 0.01,
      JSON.stringify(r.json));

    // P0-2: pending replenishment — admin only, never touches estimates.
    r = await call('POST', '/api/orders', { store_name: '待補店', store_lat: 25.06, store_lng: 121.54, recipient_name: '待補客', recipient_lat: 25.07, recipient_lng: 121.55 });
    const spareId = r.json.order?.id;
    r = await call('PUT', '/api/orders/' + spareId, { status: 'delivered' });
    check('mark a spare order delivered', r.json.order?.status === 'delivered', JSON.stringify(r.json));
    r = await call('POST', '/api/orders/reset-pending', { target: 50 }, demoCookie);
    check('reset-pending forbidden for general user (403)', r.status === 403);
    r = await call('POST', '/api/orders/reset-pending', { target: 50 });
    check('reset-pending returns delivered order to pending', r.status === 200 && r.json.reset_delivered >= 1 && r.json.pending_total > 0, JSON.stringify(r.json));
    r = await call('GET', '/api/orders/' + spareId);
    check('spare order is pending again, totals unchanged', r.json.order?.status === 'pending', JSON.stringify(r.json));

    r = await call('DELETE', '/api/orders/' + ids[0]);
    check('order with carbon estimate cannot be deleted (400)', r.status === 400);
    r = await call('DELETE', '/api/carbon/estimates/' + est.id);
    check('estimate soft-deleted', r.status === 200 && !!r.json.estimate.deleted_at);
    r = await call('GET', '/api/carbon/estimates');
    check('soft-deleted estimate hidden from list', r.json.estimates.length === 0);
    // Regression: re-estimating after a soft-delete must resurrect a live,
    // recalculated estimate (previously getByRoute returned the deleted row,
    // which the list hides, so the route could never be re-estimated).
    r = await call('POST', '/api/carbon/estimate', { route_id: route.route_id });
    check('re-estimate after soft-delete resurrects a live estimate',
      r.status === 200 && r.json.estimate && !r.json.estimate.deleted_at
      && Math.abs(r.json.estimate.estimated_emission_kg - route.total_distance_km * 0.078) < 1e-4
      && Math.abs(r.json.estimate.fuel_used_l - route.total_distance_km / 52) < 1e-4,
      JSON.stringify(r.json));
    r = await call('GET', '/api/carbon/estimates');
    check('resurrected estimate appears in list', r.json.estimates.length === 1 && r.json.estimates[0].route_id === route.route_id, JSON.stringify(r.json));

    // UC-05 driver status linkage: confirm -> busy, cancel-to-draft -> available.
    r = await call('POST', '/api/routes/' + drvRoute.route_id + '/confirm');
    check('confirm driver route auto-estimates', r.status === 200 && !!r.json.estimate, JSON.stringify(r.json).slice(0, 200));
    r = await call('GET', '/api/drivers');
    check('confirming a route marks its driver busy',
      r.json.drivers.find((d) => d.id === driverId)?.status === 'busy', JSON.stringify(r.json.drivers));
    r = await call('POST', '/api/routes/' + drvRoute.route_id + '/cancel');
    check('cancel driver route back to draft', r.status === 200 && r.json.route.status === 'draft');
    r = await call('GET', '/api/drivers');
    check('cancel-to-draft returns driver to available (no other confirmed route)',
      r.json.drivers.find((d) => d.id === driverId)?.status === 'available', JSON.stringify(r.json.drivers));
    r = await call('GET', '/api/carbon/estimates');
    check('driver route estimate excluded again after cancel-to-draft', r.json.estimates.length === 1, JSON.stringify(r.json));
    // Driver edit (UC-01 U) via PUT.
    r = await call('PUT', '/api/drivers/' + driverId, { phone: '0900-000-100', status: 'available' });
    check('driver edit via PUT works', r.status === 200 && r.json.driver.phone === '0900-000-100', JSON.stringify(r.json));

    r = await call('POST', '/api/esg/generate', null, demoCookie);
    check('ESG generate forbidden for general user (403)', r.status === 403);
    r = await call('POST', '/api/esg/generate');
    check('ESG generate returns 400 before 500 orders', r.status === 400 && /未達 500 筆/.test(r.json.error || ''), JSON.stringify(r.json));
    // ESG totalFuelSavedL: bulk-insert simulated orders to reach 500, then
    // generate and hand-check fuel saved = saved distance / 52.
    {
      const Database = require('better-sqlite3');
      const raw = new Database(path.join(tmp, 'test.db'));
      const cur = raw.prepare(`SELECT COUNT(*) c FROM simulated_orders WHERE status!='cancelled'`).get().c;
      const ins = raw.prepare(`INSERT INTO simulated_orders(order_no,store_name,store_lat,store_lng,recipient_name,recipient_lat,recipient_lng,status,created_at)
        VALUES(?,?,?,?,?,?,?,?,?)`);
      const now = new Date().toISOString();
      for (let i = cur; i < 500; i++) ins.run(`BULK-${i}`, '模擬店家', 25.05, 121.54, '模擬收件人', 25.055, 121.545, 'delivered', now);
      raw.close();
    }
    r = await call('POST', '/api/esg/generate');
    const esg = r.json.report;
    check('ESG report carries total_fuel_saved_l = saved_distance_km / 52',
      r.status === 201 && esg && Math.abs(esg.total_fuel_saved_l - esg.saved_distance_km / 52) < 1e-4,
      JSON.stringify(r.json));
    r = await call('POST', '/api/esg/generate');
    check('ESG duplicate generation blocked (409)', r.status === 409, JSON.stringify(r.json));
    r = await call('POST', '/api/factors', { name: 'x', factor_value: 1, unit: 'u', source: 's', effective_date: '2024-01-01' }, demoCookie);
    check('factor create forbidden for general user (403)', r.status === 403);
    r = await call('POST', '/api/factors', { name: '測試係數', factor_value: 0.1, unit: 'kgCO2e/km', source: '測試來源', effective_date: '2024-01-01', is_active: 0 });
    const testFactorId = r.json.factor?.id;
    check('factor create works for admin (UC-02 C)', r.status === 201 && !!testFactorId, JSON.stringify(r.json));
    r = await call('PUT', '/api/factors/' + testFactorId, { factor_value: 0.2 }, demoCookie);
    check('factor update forbidden for general user (403)', r.status === 403);
    r = await call('PUT', '/api/factors/' + testFactorId, { factor_value: 0.2 });
    check('factor update works for admin (UC-02 U)', r.status === 200 && r.json.factor.factor_value === 0.2, JSON.stringify(r.json));
  } catch (e) {
    console.log('FAIL: unexpected error ' + e.message); failed++;
  } finally {
    srv.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks PASSED');
  process.exit(failed ? 1 : 0);
})();
