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

    // orders
    const ids = [];
    for (let i = 0; i < 6; i++) {
      r = await call('POST', '/api/orders', { store_name: `店${i}`, store_lat: 25.1 + i * 0.01, store_lng: 121.45 + i * 0.005,
        recipient_name: `客${i}`, recipient_lat: 25.12 + i * 0.013, recipient_lng: 121.47 + i * 0.004 });
      ids.push(r.json.order?.id);
    }
    check('create 6 orders', ids.every(Boolean));
    r = await call('POST', '/api/orders', { store_name: 'x', store_lat: 200, store_lng: 0, recipient_name: 'y', recipient_lat: 0, recipient_lng: 0 });
    check('invalid latitude rejected (400)', r.status === 400);

    r = await call('POST', '/api/routes/plan', { order_ids: ids.slice(0, 4) });
    check('<5 orders rejected with 至少 5 筆訂單', r.status === 400 && /至少 5 筆訂單/.test(r.json.error || ''), JSON.stringify(r.json));
    r = await call('POST', '/api/routes/plan', { order_ids: ids });
    const route = r.json.routes?.[0];
    check('>=5 orders plan a route', r.status === 200 && route && route.stop_order.length === 6 && r.json.fallback === false && /nearest/.test(r.json.algorithm), JSON.stringify(r.json).slice(0, 200));
    r = await call('POST', '/api/routes/plan', { order_ids: ids, force_fallback: true });
    check('force_fallback splits into groups of <=3', r.json.fallback === true && r.json.routes.length === 2 && r.json.routes.every((x) => x.stop_order.length <= 3));
    const draftRoute = r.json.routes[0];
    r = await call('POST', '/api/carbon/estimate', { route_id: draftRoute.route_id });
    check('draft route cannot be estimated (400)', r.status === 400, JSON.stringify(r.json));

    r = await call('POST', '/api/routes/' + route.route_id + '/confirm');
    check('confirm draft route', r.status === 200 && r.json.route.status === 'confirmed');
    r = await call('GET', '/api/orders/' + ids[0]);
    check('confirmed route marks its orders assigned', r.json.order?.status === 'assigned', JSON.stringify(r.json));
    r = await call('POST', '/api/routes/' + route.route_id + '/cancel');
    check('cancel confirmed route returns it to draft (取消轉為草稿)', r.status === 200 && r.json.route.status === 'draft', JSON.stringify(r.json));
    r = await call('GET', '/api/orders/' + ids[0]);
    check('cancelled-back-to-draft route returns orders to pending', r.json.order?.status === 'pending', JSON.stringify(r.json));
    r = await call('POST', '/api/routes/' + route.route_id + '/confirm');
    check('re-confirm draft route', r.status === 200 && r.json.route.status === 'confirmed');
    r = await call('DELETE', '/api/orders/' + ids[0]);
    check('order referenced by a route cannot be deleted (400)', r.status === 400, JSON.stringify(r.json));
    r = await call('POST', '/api/carbon/estimate', { route_id: route.route_id });
    const est = r.json.estimate;
    check('carbon estimate works', r.status === 200 && est && Math.abs(est.estimated_emission_kg - route.total_distance_km * 0.078) < 1e-4 && Math.abs(est.fuel_used_l - route.total_distance_km / 52) < 1e-4, JSON.stringify(r.json));
    r = await call('POST', '/api/carbon/estimate', { route_id: route.route_id });
    check('estimate is not duplicated', r.json.estimate?.id === est.id);
    r = await call('GET', '/api/carbon/dashboard');
    check('dashboard totals', r.status === 200 && r.json.total_routes >= 1 && r.json.total_emission_kg > 0);

    r = await call('DELETE', '/api/orders/' + ids[0]);
    check('order with carbon estimate cannot be deleted (400)', r.status === 400);
    r = await call('DELETE', '/api/carbon/estimates/' + est.id);
    check('estimate soft-deleted', r.status === 200 && !!r.json.estimate.deleted_at);
    r = await call('GET', '/api/carbon/estimates');
    check('soft-deleted estimate hidden from list', r.json.estimates.length === 0);

    r = await call('POST', '/api/esg/generate', null, demoCookie);
    check('ESG generate forbidden for general user (403)', r.status === 403);
    r = await call('POST', '/api/esg/generate');
    check('ESG generate returns 400 before 500 orders', r.status === 400 && /未達 500 筆/.test(r.json.error || ''), JSON.stringify(r.json));
    r = await call('POST', '/api/factors', { name: 'x', factor_value: 1, unit: 'u', source: 's', effective_date: '2024-01-01' }, demoCookie);
    check('factor create forbidden for general user (403)', r.status === 403);
  } catch (e) {
    console.log('FAIL: unexpected error ' + e.message); failed++;
  } finally {
    srv.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks PASSED');
  process.exit(failed ? 1 : 0);
})();
