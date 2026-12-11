'use strict';
const now = () => new Date().toISOString();
const STATUS = ['available', 'busy', 'offline'];
function validate(d, partial = false) {
  const errs = [];
  if (!partial || d.name !== undefined) if (typeof d.name !== 'string' || !d.name.trim()) errs.push('name 必填');
  if (d.status !== undefined && !STATUS.includes(d.status)) errs.push('status 不合法');
  if (d.current_lat != null && !(typeof d.current_lat === 'number' && d.current_lat >= -90 && d.current_lat <= 90)) errs.push('current_lat 不合法');
  if (d.current_lng != null && !(typeof d.current_lng === 'number' && d.current_lng >= -180 && d.current_lng <= 180)) errs.push('current_lng 不合法');
  return errs;
}
function list(db) { return db.prepare('SELECT * FROM delivery_drivers ORDER BY id').all(); }
function get(db, id) { return db.prepare('SELECT * FROM delivery_drivers WHERE id=?').get(id); }
function create(db, d) {
  const r = db.prepare('INSERT INTO delivery_drivers(name,phone,vehicle,current_lat,current_lng,status,created_at) VALUES(?,?,?,?,?,?,?)')
    .run(d.name, d.phone ?? null, d.vehicle ?? '燃油機車', d.current_lat ?? null, d.current_lng ?? null, d.status || 'available', now());
  return get(db, r.lastInsertRowid);
}
function update(db, id, d) {
  const m = { ...get(db, id) };
  for (const f of ['name', 'phone', 'vehicle', 'current_lat', 'current_lng', 'status']) if (d[f] !== undefined) m[f] = d[f];
  db.prepare('UPDATE delivery_drivers SET name=?,phone=?,vehicle=?,current_lat=?,current_lng=?,status=? WHERE id=?')
    .run(m.name, m.phone, m.vehicle, m.current_lat, m.current_lng, m.status, id);
  return get(db, id);
}
function hasEstimate(db, id) {
  return !!db.prepare('SELECT 1 FROM carbon_estimates e JOIN delivery_routes r ON r.id=e.route_id WHERE r.driver_id=?').get(id);
}
function remove(db, id) {
  db.prepare('UPDATE delivery_routes SET driver_id=NULL WHERE driver_id=?').run(id);
  return db.prepare('DELETE FROM delivery_drivers WHERE id=?').run(id);
}
module.exports = { validate, list, get, create, update, remove, hasEstimate };
