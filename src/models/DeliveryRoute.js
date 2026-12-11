'use strict';
const now = () => new Date().toISOString();
function parse(r) { return r ? { ...r, stop_order: JSON.parse(r.stop_order) } : r; }
function nextNo(db) {
  const d = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const n = db.prepare('SELECT COUNT(*) c FROM delivery_routes WHERE route_no LIKE ?').get(`RT-${d}-%`).c + 1;
  let no = `RT-${d}-${String(n).padStart(3, '0')}`, k = n;
  while (db.prepare('SELECT 1 FROM delivery_routes WHERE route_no=?').get(no)) no = `RT-${d}-${String(++k).padStart(3, '0')}`;
  return no;
}
function create(db, { driver_id, stop_order, total_distance_km }) {
  const no = nextNo(db);
  const r = db.prepare('INSERT INTO delivery_routes(route_no,driver_id,stop_order,total_distance_km,status,created_at) VALUES(?,?,?,?,?,?)')
    .run(no, driver_id ?? null, JSON.stringify(stop_order), total_distance_km, 'draft', now());
  return get(db, r.lastInsertRowid);
}
function get(db, id) { return parse(db.prepare('SELECT * FROM delivery_routes WHERE id=?').get(id)); }
function list(db) { return db.prepare('SELECT * FROM delivery_routes ORDER BY id DESC').all().map(parse); }
function setStatus(db, id, status) { db.prepare('UPDATE delivery_routes SET status=? WHERE id=?').run(status, id); return get(db, id); }
function remove(db, id) { return db.prepare('DELETE FROM delivery_routes WHERE id=?').run(id); }
module.exports = { create, get, list, setStatus, remove };
