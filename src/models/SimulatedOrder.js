'use strict';
const now = () => new Date().toISOString();
const FIELDS = ['store_name', 'store_lat', 'store_lng', 'recipient_name', 'recipient_lat', 'recipient_lng'];

function validate(o, partial = false) {
  const errs = [];
  for (const f of ['store_name', 'recipient_name']) {
    if (!partial || o[f] !== undefined) if (typeof o[f] !== 'string' || !o[f].trim()) errs.push(`${f} 必填`);
  }
  for (const f of ['store_lat', 'recipient_lat']) {
    if (!partial || o[f] !== undefined) if (typeof o[f] !== 'number' || !(o[f] >= -90 && o[f] <= 90)) errs.push(`${f} 必須為 -90..90 的數字`);
  }
  for (const f of ['store_lng', 'recipient_lng']) {
    if (!partial || o[f] !== undefined) if (typeof o[f] !== 'number' || !(o[f] >= -180 && o[f] <= 180)) errs.push(`${f} 必須為 -180..180 的數字`);
  }
  if (o.status !== undefined && !['pending', 'assigned', 'delivered', 'cancelled'].includes(o.status)) errs.push('status 不合法');
  return errs;
}
function list(db) { return db.prepare('SELECT * FROM simulated_orders ORDER BY id DESC').all(); }
function get(db, id) { return db.prepare('SELECT * FROM simulated_orders WHERE id=?').get(id); }
function create(db, o) {
  const n = db.prepare('SELECT COALESCE(MAX(id),0)+1 AS n FROM simulated_orders').get().n;
  let orderNo = o.order_no || `SIM-${String(n).padStart(5, '0')}`;
  while (db.prepare('SELECT 1 FROM simulated_orders WHERE order_no=?').get(orderNo)) orderNo += 'x';
  const r = db.prepare(`INSERT INTO simulated_orders(order_no,store_name,store_lat,store_lng,recipient_name,recipient_lat,recipient_lng,status,created_at)
    VALUES(?,?,?,?,?,?,?,?,?)`).run(orderNo, o.store_name, o.store_lat, o.store_lng, o.recipient_name, o.recipient_lat, o.recipient_lng, o.status || 'pending', now());
  return get(db, r.lastInsertRowid);
}
function update(db, id, o) {
  const cur = get(db, id);
  const m = { ...cur };
  for (const f of [...FIELDS, 'status']) if (o[f] !== undefined) m[f] = o[f];
  db.prepare(`UPDATE simulated_orders SET store_name=?,store_lat=?,store_lng=?,recipient_name=?,recipient_lat=?,recipient_lng=?,status=? WHERE id=?`)
    .run(m.store_name, m.store_lat, m.store_lng, m.recipient_name, m.recipient_lat, m.recipient_lng, m.status, id);
  return get(db, id);
}
/** true if the order belongs to a route that has a carbon estimate */
function hasEstimate(db, id) {
  const routes = db.prepare('SELECT id, stop_order FROM delivery_routes').all();
  for (const r of routes) {
    let ids = []; try { ids = JSON.parse(r.stop_order); } catch (_) {}
    if (ids.includes(Number(id)) && db.prepare('SELECT 1 FROM carbon_estimates WHERE route_id=?').get(r.id)) return true;
  }
  return false;
}
/** true if the order is referenced by any non-cancelled route (even without an estimate) */
function inRoute(db, id) {
  const routes = db.prepare(`SELECT stop_order FROM delivery_routes WHERE status!='cancelled'`).all();
  for (const r of routes) {
    let ids = []; try { ids = JSON.parse(r.stop_order); } catch (_) {}
    if (ids.includes(Number(id))) return true;
  }
  return false;
}
function remove(db, id) { return db.prepare('DELETE FROM simulated_orders WHERE id=?').run(id); }
module.exports = { validate, list, get, create, update, remove, hasEstimate, inRoute };
