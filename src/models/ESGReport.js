'use strict';
function get(db, id) { return db.prepare('SELECT * FROM esg_reports WHERE id=?').get(id); }
function list(db) { return db.prepare('SELECT * FROM esg_reports WHERE deleted_at IS NULL ORDER BY id DESC').all(); }
function nextNo(db) {
  const d = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  let n = db.prepare('SELECT COUNT(*) c FROM esg_reports WHERE report_no LIKE ?').get(`ESG-${d}-%`).c + 1;
  let no = `ESG-${d}-${String(n).padStart(3, '0')}`;
  while (db.prepare('SELECT 1 FROM esg_reports WHERE report_no=?').get(no)) no = `ESG-${d}-${String(++n).padStart(3, '0')}`;
  return no;
}
function create(db, r) {
  const x = db.prepare(`INSERT INTO esg_reports(report_no,total_orders,total_distance_km,total_emission_kg,total_reduction_kg,saved_distance_km,period_start,period_end,created_at,baseline_emission_kg,total_fuel_saved_l)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(nextNo(db), r.total_orders, r.total_distance_km, r.total_emission_kg, r.total_reduction_kg, r.saved_distance_km, r.period_start ?? null, r.period_end ?? null, new Date().toISOString(), r.baseline_emission_kg ?? 0, r.total_fuel_saved_l ?? 0);
  return get(db, x.lastInsertRowid);
}
function softDelete(db, id) { db.prepare('UPDATE esg_reports SET deleted_at=? WHERE id=?').run(new Date().toISOString(), id); return get(db, id); }
module.exports = { get, list, create, softDelete };
