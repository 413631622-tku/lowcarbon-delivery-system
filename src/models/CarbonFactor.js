'use strict';
const now = () => new Date().toISOString();
const EMISSION_NAME = '燃油機車每公里碳排係數';
const FUEL_NAME = '噴射引擎機車平均油耗';
const DEFAULTS = [
  { name: EMISSION_NAME, factor_value: 0.078, unit: 'kgCO2e/km',
    source: '環境部《淨零綠生活行動指引》運具每人每公里排放量（燃油機車）', effective_date: '2023-04-01' },
  { name: FUEL_NAME, factor_value: 52, unit: 'km/L',
    source: '環境部 機車第五期排放標準 標準行車型態測試（噴射引擎機車每公升汽油可行駛52公里）', effective_date: '2009-01-08' },
];
function list(db) { return db.prepare('SELECT * FROM carbon_factors ORDER BY id').all(); }
function get(db, id) { return db.prepare('SELECT * FROM carbon_factors WHERE id=?').get(id); }
function getActive(db, name) {
  return db.prepare('SELECT * FROM carbon_factors WHERE name=? AND is_active=1 ORDER BY effective_date DESC, id DESC').get(name);
}
function validate(f, partial = false) {
  const errs = [];
  for (const k of ['name', 'unit', 'source', 'effective_date']) if (!partial || f[k] !== undefined) if (typeof f[k] !== 'string' || !f[k].trim()) errs.push(`${k} 必填`);
  if (!partial || f.factor_value !== undefined) if (typeof f.factor_value !== 'number' || !(f.factor_value > 0)) errs.push('factor_value 必須為大於 0 的數字');
  return errs;
}
function create(db, f) {
  const r = db.prepare('INSERT INTO carbon_factors(name,factor_value,unit,source,effective_date,is_active,created_at) VALUES(?,?,?,?,?,?,?)')
    .run(f.name, f.factor_value, f.unit, f.source, f.effective_date, f.is_active === 0 || f.is_active === false ? 0 : 1, now());
  return get(db, r.lastInsertRowid);
}
function update(db, id, f) {
  const m = { ...get(db, id) };
  for (const k of ['name', 'factor_value', 'unit', 'source', 'effective_date']) if (f[k] !== undefined) m[k] = f[k];
  if (f.is_active !== undefined) m.is_active = f.is_active ? 1 : 0;
  db.prepare('UPDATE carbon_factors SET name=?,factor_value=?,unit=?,source=?,effective_date=?,is_active=? WHERE id=?')
    .run(m.name, m.factor_value, m.unit, m.source, m.effective_date, m.is_active, id);
  return get(db, id);
}
function deactivate(db, id) { db.prepare('UPDATE carbon_factors SET is_active=0 WHERE id=?').run(id); return get(db, id); }
module.exports = { EMISSION_NAME, FUEL_NAME, DEFAULTS, list, get, getActive, validate, create, update, deactivate };
