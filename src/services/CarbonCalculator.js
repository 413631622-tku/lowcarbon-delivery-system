'use strict';
const db = require('../db');
const Matrix = require('../models/RoadNetworkMatrix');
const Factor = require('../models/CarbonFactor');
const Estimate = require('../models/CarbonEstimate');
const Report = require('../models/ESGReport');
const Route = require('../models/DeliveryRoute');
const Order = require('../models/SimulatedOrder');
const { fetchRoadRoute } = require('./osrm');

const ESG_THRESHOLD = 500;
const r6 = (x) => Math.round(x * 1e6) / 1e6;

function activeFactors() {
  const e = Factor.getActive(db, Factor.EMISSION_NAME), f = Factor.getActive(db, Factor.FUEL_NAME);
  if (!e || !f) throw Object.assign(new Error('找不到啟用中的碳排係數（燃油機車每公里碳排係數 / 噴射引擎機車平均油耗）'), { status: 400 });
  return { emission_per_km: e.factor_value, km_per_l: f.factor_value };
}

/** One leg, preferring a cached road distance, else haversine. */
function legKm(a, b) {
  const hit = Matrix.find(db, a, b);
  return hit ? hit.distance_km : Matrix.haversine(a, b);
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
    return s + legKm(origin, store) + legKm(store, rec) + legKm(rec, origin);
  }, 0);
}

/**
 * Road-based baseline: one OSRM call per order (origin -> store -> recipient
 * -> origin), run in parallel. A failed order falls back to the cached /
 * haversine baseline for that order. Each road leg is cached in
 * road_network_matrix so later sync reads reuse it.
 */
async function baselineKmAsync(route) {
  const ids = route.stop_order;
  if (!ids || !ids.length) return 0;
  const first = Order.get(db, ids[0]);
  if (!first) return 0;
  const origin = { lat: first.store_lat, lng: first.store_lng };
  const parts = await Promise.all(ids.map(async (id) => {
    const o = Order.get(db, id);
    if (!o) return 0;
    const store = { lat: o.store_lat, lng: o.store_lng };
    const rec = { lat: o.recipient_lat, lng: o.recipient_lng };
    try {
      const r = await fetchRoadRoute([origin, store, rec, origin]);
      const legs = [[origin, store], [store, rec], [rec, origin]];
      legs.forEach(([a, b], i) => {
        const leg = r.legs[i];
        try { if (leg && !Matrix.find(db, a, b)) Matrix.save(db, a, b, leg.distance_km, leg.duration_min); } catch (_) {}
      });
      return r.distance_km;
    } catch (_) {
      return legKm(origin, store) + legKm(store, rec) + legKm(rec, origin);
    }
  }));
  return parts.reduce((s, x) => s + x, 0);
}

class CarbonCalculator {
  /** factor optional: {emission_per_km, km_per_l}; default = ACTIVE CarbonFactor rows */
  async estimateRouteEmission(route, factor) {
    const existing = Estimate.getByRoute(db, route.id);
    if (existing) return existing;
    const f = factor || activeFactors();
    const emission = route.total_distance_km * f.emission_per_km;
    const fuel = route.total_distance_km / f.km_per_l;
    const baseline = (await baselineKmAsync(route)) * f.emission_per_km;
    const reduction = baseline - emission;
    return Estimate.create(db, { route_id: route.id, fuel_used_l: r6(fuel), baseline_emission_kg: r6(baseline),
      estimated_emission_kg: r6(emission), reduction_kg: r6(reduction), reduction_rate: baseline > 0 ? r6(reduction / baseline) : 0 });
  }

  async estimateByRouteId(routeId) {
    const route = Route.get(db, routeId);
    if (!route) throw Object.assign(new Error('找不到路線'), { status: 404 });
    if (route.status === 'cancelled') throw Object.assign(new Error('已取消的路線不能估算碳排'), { status: 400 });
    if (route.status !== 'confirmed') throw Object.assign(new Error(`請先確認路線再估算碳排（目前狀態：${route.status === 'draft' ? '草稿' : route.status}）`), { status: 400 });
    return this.estimateRouteEmission(route);
  }

  dashboard() {
    const one = (sql) => db.prepare(sql).get();
    const t = one(`SELECT COUNT(*) c FROM simulated_orders WHERE status!='cancelled'`).c;
    const rt = one(`SELECT COUNT(*) c FROM delivery_routes WHERE status!='cancelled'`).c;
    // Total distance covers ALL non-cancelled routes; emission/reduction only
    // cover routes that already have an estimate (see README/AUDIT.md A5).
    const d = one(`SELECT COALESCE(SUM(total_distance_km),0) d FROM delivery_routes WHERE status!='cancelled'`).d;
    const s = one(`SELECT COALESCE(SUM(e.estimated_emission_kg),0) em, COALESCE(SUM(e.reduction_kg),0) rd
      FROM carbon_estimates e JOIN delivery_routes r ON r.id=e.route_id WHERE e.deleted_at IS NULL`);
    return { total_orders: t, total_routes: rt, total_distance_km: r6(d), total_emission_kg: r6(s.em), total_reduction_kg: r6(s.rd) };
  }

  async generateESGReport() {
    const total = db.prepare(`SELECT COUNT(*) c FROM simulated_orders WHERE status!='cancelled'`).get().c;
    if (total < ESG_THRESHOLD) return { ok: false, status: 400, error: '累計模擬訂單未達 500 筆', total_orders: total };
    const rows = db.prepare(`SELECT e.*, r.total_distance_km, r.stop_order FROM carbon_estimates e
      JOIN delivery_routes r ON r.id=e.route_id WHERE e.deleted_at IS NULL`).all();
    let dist = 0, em = 0, red = 0, baseKm = 0;
    for (const x of rows) {
      dist += x.total_distance_km; em += x.estimated_emission_kg; red += x.reduction_kg;
    }
    // Road-based baseline, one OSRM round-trip per order, in parallel.
    const baseParts = await Promise.all(rows.map((x) => baselineKmAsync({ stop_order: JSON.parse(x.stop_order) })));
    baseKm = baseParts.reduce((s, v) => s + v, 0);
    const agg = { total_orders: total, total_distance_km: r6(dist), total_emission_kg: r6(em),
      total_reduction_kg: r6(red), saved_distance_km: r6(baseKm - dist) };
    // Duplicate guard: if the latest report already has exactly these
    // aggregates, nothing new has been estimated since it — refuse to mint
    // another identical report (live had 510 identical copies).
    const latest = db.prepare(`SELECT * FROM esg_reports WHERE deleted_at IS NULL ORDER BY id DESC LIMIT 1`).get();
    if (latest && latest.total_orders === agg.total_orders && latest.total_distance_km === agg.total_distance_km
      && latest.total_emission_kg === agg.total_emission_kg && latest.total_reduction_kg === agg.total_reduction_kg
      && latest.saved_distance_km === agg.saved_distance_km) {
      return { ok: false, status: 409, error: `自上一份報告（${latest.report_no}）後沒有新的估算資料，內容完全相同，未重複產生`, report_no: latest.report_no };
    }
    const report = Report.create(db, { ...agg,
      period_start: rows.length ? rows.reduce((m, x) => (x.created_at < m ? x.created_at : m), rows[0].created_at) : null,
      period_end: new Date().toISOString() });
    return { ok: true, report };
  }
}
module.exports = new CarbonCalculator();
module.exports.CarbonCalculator = CarbonCalculator;
module.exports.ESG_THRESHOLD = ESG_THRESHOLD;
