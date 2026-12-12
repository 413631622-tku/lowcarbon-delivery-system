'use strict';
function getByRoute(db, routeId) { return db.prepare('SELECT * FROM carbon_estimates WHERE route_id=?').get(routeId); }
function get(db, id) { return db.prepare('SELECT * FROM carbon_estimates WHERE id=?').get(id); }
// Only estimates of CONFIRMED routes are listed/counted: an estimate kept
// for audit after cancel-to-draft must not show up in dashboard/recent/ESG
// until the route is confirmed again (Part 6).
function list(db) {
  return db.prepare(`SELECT e.*, r.route_no FROM carbon_estimates e JOIN delivery_routes r ON r.id=e.route_id
    WHERE e.deleted_at IS NULL AND r.status='confirmed' ORDER BY e.id DESC`).all();
}
function create(db, e) {
  const r = db.prepare(`INSERT INTO carbon_estimates(route_id,fuel_used_l,baseline_emission_kg,estimated_emission_kg,reduction_kg,reduction_rate,created_at)
    VALUES(?,?,?,?,?,?,?)`).run(e.route_id, e.fuel_used_l, e.baseline_emission_kg, e.estimated_emission_kg, e.reduction_kg, e.reduction_rate, new Date().toISOString());
  return get(db, r.lastInsertRowid);
}
function softDelete(db, id) { db.prepare('UPDATE carbon_estimates SET deleted_at=? WHERE id=?').run(new Date().toISOString(), id); return get(db, id); }
// Re-estimate after a soft-delete: resurrect the same row (route_id is
// UNIQUE, so a fresh INSERT would fail) with recalculated values and a new
// created_at, clearing deleted_at. The row is preserved, not physically
// deleted, keeping the carbon-domain audit-retention principle.
function resurrect(db, id, e) {
  db.prepare(`UPDATE carbon_estimates SET fuel_used_l=?, baseline_emission_kg=?, estimated_emission_kg=?,
    reduction_kg=?, reduction_rate=?, created_at=?, deleted_at=NULL WHERE id=?`)
    .run(e.fuel_used_l, e.baseline_emission_kg, e.estimated_emission_kg, e.reduction_kg, e.reduction_rate, new Date().toISOString(), id);
  return get(db, id);
}
module.exports = { getByRoute, get, list, create, softDelete, resurrect };
