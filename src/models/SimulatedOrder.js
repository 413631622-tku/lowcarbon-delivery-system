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

/**
 * Replenish the pending pool (Part 3, P0-2) without touching any estimate or
 * report. Two safe steps only:
 *  A. 'assigned' orders that are NOT in any confirmed route (e.g. left behind
 *     by abandoned draft routes) go back to pending.
 *  B. If pending is still below `target` (default 50, the seeded count), flip
 *     the oldest 'delivered' orders to pending — but never an order that is
 *     in a non-cancelled route or has a carbon estimate.
 * The 500-order ESG threshold is untouched: total non-cancelled orders never
 * change, only their status.
 */
function resetPending(db, target = 50) {
  let resetAssigned = 0, resetDelivered = 0;
  const routes = db.prepare('SELECT stop_order, status FROM delivery_routes').all();
  const inConfirmed = new Set();
  for (const r of routes) {
    if (r.status !== 'confirmed') continue;
    try { for (const id of JSON.parse(r.stop_order)) inConfirmed.add(Number(id)); } catch (_) {}
  }
  let pending = db.prepare(`SELECT COUNT(*) c FROM simulated_orders WHERE status='pending'`).get().c;
  // Step A is capped by the target too: never flip more assigned orders than
  // needed to reach it (the seed itself has 55 'assigned' orders that were
  // never in a route; flipping all of them would overshoot to 100 pending).
  for (const o of db.prepare(`SELECT * FROM simulated_orders WHERE status='assigned' ORDER BY id ASC`).all()) {
    if (pending >= target) break;
    if (inConfirmed.has(o.id)) continue;
    db.prepare(`UPDATE simulated_orders SET status='pending' WHERE id=?`).run(o.id);
    resetAssigned++;
    pending++;
  }
  if (pending < target) {
    for (const o of db.prepare(`SELECT * FROM simulated_orders WHERE status='delivered' ORDER BY id ASC`).all()) {
      if (pending >= target) break;
      if (hasEstimate(db, o.id) || inRoute(db, o.id)) continue;
      db.prepare(`UPDATE simulated_orders SET status='pending' WHERE id=?`).run(o.id);
      resetDelivered++;
      pending++;
    }
  }
  const total = db.prepare(`SELECT COUNT(*) c FROM simulated_orders WHERE status='pending'`).get().c;
  return { reset_assigned: resetAssigned, reset_delivered: resetDelivered, pending_total: total };
}
module.exports = { validate, list, get, create, update, remove, hasEstimate, inRoute, resetPending };
