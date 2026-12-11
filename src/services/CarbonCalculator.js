'use strict';
const db = require('../db');
const Matrix = require('../models/RoadNetworkMatrix');
const Factor = require('../models/CarbonFactor');
const Estimate = require('../models/CarbonEstimate');
const Report = require('../models/ESGReport');
const Route = require('../models/DeliveryRoute');
const Order = require('../models/SimulatedOrder');

const ESG_THRESHOLD = 500;
const r6 = (x) => Math.round(x * 1e6) / 1e6;

function activeFactors() {
  const e = Factor.getActive(db, Factor.EMISSION_NAME), f = Factor.getActive(db, Factor.FUEL_NAME);
  if (!e || !f) throw Object.assign(new Error('找不到啟用中的碳排係數（燃油機車每公里碳排係數 / 噴射引擎機車平均油耗）'), { status: 400 });
  return { emission_per_km: e.factor_value, km_per_l: f.factor_value };
}
// Baseline (unbundled) distance: each order delivered on its OWN round trip
// from the route origin (the first order's store): origin -> store -> recipient
// -> origin, summed over orders. The midterm doc does not define the baseline
// formula; the previous version summed only direct store->recipient legs, which
// the bundled route can never beat (it also pays inter-order travel), so every
// estimate showed a NEGATIVE reduction. Round-trip baseline is the standard
// "one rider per order, returning to base" comparison.
function baselineKm(route) {
  const ids = route.stop_order;
  if (!ids || !ids.length) return 0;
  const first = Order.get(db, ids[0]);
  if (!first) return 0;
  const origin = { lat: first.store_lat, lng: first.store_lng };
  return ids.reduce((s, id) => {
    const o = Order.get(db, id);
    if (!o) return s;
    const store = { lat: o.store_lat, lng: o.store_lng };
    const rec = { lat: o.recipient_lat, lng: o.recipient_lng };
    return s + Matrix.haversine(origin, store) + Matrix.haversine(store, rec) + Matrix.haversine(rec, origin);
  }, 0);
}

class CarbonCalculator {
  /** factor optional: {emission_per_km, km_per_l}; default = ACTIVE CarbonFactor rows */
  estimateRouteEmission(route, factor) {
    const existing = Estimate.getByRoute(db, route.id);
    if (existing) return existing;
    const f = factor || activeFactors();
    const emission = route.total_distance_km * f.emission_per_km;
    const fuel = route.total_distance_km / f.km_per_l;
    const baseline = baselineKm(route) * f.emission_per_km;
    const reduction = baseline - emission;
    return Estimate.create(db, { route_id: route.id, fuel_used_l: r6(fuel), baseline_emission_kg: r6(baseline),
      estimated_emission_kg: r6(emission), reduction_kg: r6(reduction), reduction_rate: baseline > 0 ? r6(reduction / baseline) : 0 });
  }

  estimateByRouteId(routeId) {
    const route = Route.get(db, routeId);
    if (!route) throw Object.assign(new Error('找不到路線'), { status: 404 });
    if (route.status === 'cancelled') throw Object.assign(new Error('已取消的路線不能估算碳排'), { status: 400 });
    return this.estimateRouteEmission(route);
  }

  dashboard() {
    const one = (sql) => db.prepare(sql).get();
    const t = one(`SELECT COUNT(*) c FROM simulated_orders WHERE status!='cancelled'`).c;
    const rt = one(`SELECT COUNT(*) c FROM delivery_routes WHERE status!='cancelled'`).c;
    const s = one(`SELECT COALESCE(SUM(r.total_distance_km),0) d, COALESCE(SUM(e.estimated_emission_kg),0) em, COALESCE(SUM(e.reduction_kg),0) rd
      FROM carbon_estimates e JOIN delivery_routes r ON r.id=e.route_id WHERE e.deleted_at IS NULL`);
    return { total_orders: t, total_routes: rt, total_distance_km: r6(s.d), total_emission_kg: r6(s.em), total_reduction_kg: r6(s.rd) };
  }

  generateESGReport() {
    const total = db.prepare(`SELECT COUNT(*) c FROM simulated_orders WHERE status!='cancelled'`).get().c;
    if (total < ESG_THRESHOLD) return { ok: false, status: 400, error: '累計模擬訂單未達 500 筆', total_orders: total };
    const rows = db.prepare(`SELECT e.*, r.total_distance_km, r.stop_order FROM carbon_estimates e
      JOIN delivery_routes r ON r.id=e.route_id WHERE e.deleted_at IS NULL`).all();
    let dist = 0, em = 0, red = 0, baseKm = 0;
    for (const x of rows) {
      dist += x.total_distance_km; em += x.estimated_emission_kg; red += x.reduction_kg;
      baseKm += baselineKm({ stop_order: JSON.parse(x.stop_order) });
    }
    const report = Report.create(db, { total_orders: total, total_distance_km: r6(dist), total_emission_kg: r6(em),
      total_reduction_kg: r6(red), saved_distance_km: r6(baseKm - dist),
      period_start: rows.length ? rows.reduce((m, x) => (x.created_at < m ? x.created_at : m), rows[0].created_at) : null,
      period_end: new Date().toISOString() });
    return { ok: true, report };
  }
}
module.exports = new CarbonCalculator();
module.exports.CarbonCalculator = CarbonCalculator;
module.exports.ESG_THRESHOLD = ESG_THRESHOLD;
