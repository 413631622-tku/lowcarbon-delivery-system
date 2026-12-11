'use strict';
function getByRoute(db, routeId) { return db.prepare('SELECT * FROM carbon_estimates WHERE route_id=?').get(routeId); }
function get(db, id) { return db.prepare('SELECT * FROM carbon_estimates WHERE id=?').get(id); }
function list(db) {
  return db.prepare(`SELECT e.*, r.route_no FROM carbon_estimates e JOIN delivery_routes r ON r.id=e.route_id
    WHERE e.deleted_at IS NULL ORDER BY e.id DESC`).all();
}
function create(db, e) {
  const r = db.prepare(`INSERT INTO carbon_estimates(route_id,fuel_used_l,baseline_emission_kg,estimated_emission_kg,reduction_kg,reduction_rate,created_at)
    VALUES(?,?,?,?,?,?,?)`).run(e.route_id, e.fuel_used_l, e.baseline_emission_kg, e.estimated_emission_kg, e.reduction_kg, e.reduction_rate, new Date().toISOString());
  return get(db, r.lastInsertRowid);
}
function softDelete(db, id) { db.prepare('UPDATE carbon_estimates SET deleted_at=? WHERE id=?').run(new Date().toISOString(), id); return get(db, id); }
module.exports = { getByRoute, get, list, create, softDelete };
