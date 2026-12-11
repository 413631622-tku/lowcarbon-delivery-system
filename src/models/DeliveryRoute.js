'use strict';
const now = () => new Date().toISOString();
function parse(r) {
  if (!r) return r;
  const out = { ...r, stop_order: JSON.parse(r.stop_order) };
  // geometry is stored as JSON text at plan time (P1-4); legacy rows have NULL.
  try { out.geometry = r.geometry ? JSON.parse(r.geometry) : null; } catch (_) { out.geometry = null; }
  out.road_following = !!r.road_following;
  return out;
}
function nextNo(db) {
  const d = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const n = db.prepare('SELECT COUNT(*) c FROM delivery_routes WHERE route_no LIKE ?').get(`RT-${d}-%`).c + 1;
  let no = `RT-${d}-${String(n).padStart(3, '0')}`, k = n;
  while (db.prepare('SELECT 1 FROM delivery_routes WHERE route_no=?').get(no)) no = `RT-${d}-${String(++k).padStart(3, '0')}`;
  return no;
}
function create(db, { driver_id, stop_order, total_distance_km, geometry = null, road_following = false, driver_leg_km = 0 }) {
  const no = nextNo(db);
  const r = db.prepare(`INSERT INTO delivery_routes(route_no,driver_id,stop_order,total_distance_km,status,created_at,geometry,road_following,driver_leg_km)
    VALUES(?,?,?,?,?,?,?,?,?)`)
    .run(no, driver_id ?? null, JSON.stringify(stop_order), total_distance_km, 'draft', now(),
      geometry ? JSON.stringify(geometry) : null, road_following ? 1 : 0, driver_leg_km || 0);
  return get(db, r.lastInsertRowid);
}
function get(db, id) { return parse(db.prepare('SELECT * FROM delivery_routes WHERE id=?').get(id)); }
function list(db) { return db.prepare('SELECT * FROM delivery_routes ORDER BY id DESC').all().map(parse); }
/** Same stop_order set (order-insensitive) already has a draft/confirmed route? */
function findDuplicate(db, orderIds) {
  const want = [...orderIds].map(Number).sort((a, b) => a - b).join(',');
  for (const r of list(db)) {
    if (r.status === 'cancelled') continue;
    const have = [...r.stop_order].map(Number).sort((a, b) => a - b).join(',');
    if (have === want) return r;
  }
  return null;
}
function setStatus(db, id, status) { db.prepare('UPDATE delivery_routes SET status=? WHERE id=?').run(status, id); return get(db, id); }
function remove(db, id) { return db.prepare('DELETE FROM delivery_routes WHERE id=?').run(id); }
module.exports = { create, get, list, findDuplicate, setStatus, remove };
