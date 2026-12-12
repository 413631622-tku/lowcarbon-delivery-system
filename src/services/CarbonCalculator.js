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
/**
 * Baseline origin (P1-7): the same start point the actual route uses — the
 * assigned driver's current location when one is stored, otherwise the first
 * store. Keeping route and baseline on the same origin is what makes the
 * reduction comparison honest; the old code always used the first store even
 * though the route could start elsewhere.
 */
function baselineOrigin(route) {
  if (route.driver_id != null) {
    const Driver = require('../models/DeliveryDriver');
    const d = Driver.get(db, route.driver_id);
    if (d && d.current_lat != null && d.current_lng != null) return { lat: d.current_lat, lng: d.current_lng };
  }
  const first = Order.get(db, route.stop_order?.[0]);
  return first ? { lat: first.store_lat, lng: first.store_lng } : null;
}

function baselineKm(route) {
  const ids = route.stop_order;
  if (!ids || !ids.length) return 0;
  const origin = baselineOrigin(route);
  if (!origin) return 0;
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
  const origin = baselineOrigin(route);
  if (!origin) return 0;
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
  /**
   * Shared calculation for the persisted estimate and the plan-time preview
   * (UC-04): same factors, same baseline (same routing endpoint), so the
   * preview a dispatcher sees before confirming matches the estimate stored
   * on confirm.
   */
  async _computeValues(route, factor) {
    const f = factor || activeFactors();
    const emission = route.total_distance_km * f.emission_per_km;
    const fuel = route.total_distance_km / f.km_per_l;
    const baseKm = await baselineKmAsync(route);
    const baseline = baseKm * f.emission_per_km;
    const reduction = baseline - emission;
    return { route_id: route.id, total_distance_km: route.total_distance_km,
      baseline_distance_km: r6(baseKm), fuel_used_l: r6(fuel), baseline_emission_kg: r6(baseline),
      estimated_emission_kg: r6(emission), reduction_kg: r6(reduction),
      reduction_rate: baseline > 0 ? r6(reduction / baseline) : 0 };
  }

  /**
   * UC-04 auto-estimate preview (Activity/Sequence steps 13-20): computed
   * right after planning, shown with the route BEFORE the dispatcher
   * confirms or cancels-to-draft. Deliberately NOT persisted, so a draft
   * route never pollutes dashboard/ESG totals; confirming the route stores
   * the estimate (see POST /api/routes/:id/confirm).
   */
  async previewRouteEmission(route, factor) {
    return { preview: true, ...(await this._computeValues(route, factor)) };
  }

  /** factor optional: {emission_per_km, km_per_l}; default = ACTIVE CarbonFactor rows */
  async estimateRouteEmission(route, factor) {
    const existing = Estimate.getByRoute(db, route.id);
    if (existing && !existing.deleted_at) return existing;
    const c = await this._computeValues(route, factor);
    const values = { route_id: c.route_id, fuel_used_l: c.fuel_used_l, baseline_emission_kg: c.baseline_emission_kg,
      estimated_emission_kg: c.estimated_emission_kg, reduction_kg: c.reduction_kg, reduction_rate: c.reduction_rate };
    // A soft-deleted estimate must not block re-estimation: getByRoute has
    // no deleted_at filter (by design, for audit lookups) and route_id is
    // UNIQUE, so resurrect that row with the recalculated values instead of
    // returning the deleted row (which the list endpoint hides) or INSERTing.
    return existing ? Estimate.resurrect(db, existing.id, values) : Estimate.create(db, values);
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
    // P0-1: distance, emission, reduction AND route count are all computed
    // over the SAME set — non-cancelled routes that already have an estimate.
    // The old code summed distance over ALL non-cancelled routes but emission
    // only over estimated ones (live: 273.591 km vs 7.897 kg, while
    // 273.591 x 0.078 = 21.34 kg), so the numbers visibly did not add up.
    // With this set, total_emission = total_distance x 0.078 (within rounding).
    // Part 6: only CONFIRMED routes count — a draft preview is never stored,
    // and an estimate kept for audit after cancel-to-draft is excluded
    // until the route is confirmed again.
    const s = one(`SELECT COUNT(DISTINCT r.id) rt, COALESCE(SUM(r.total_distance_km),0) d,
        COALESCE(SUM(e.estimated_emission_kg),0) em, COALESCE(SUM(e.reduction_kg),0) rd
      FROM carbon_estimates e JOIN delivery_routes r ON r.id=e.route_id
      WHERE e.deleted_at IS NULL AND r.status='confirmed'`);
    return { total_orders: t, total_routes: s.rt, total_distance_km: r6(s.d), total_emission_kg: r6(s.em), total_reduction_kg: r6(s.rd) };
  }

  async generateESGReport() {
    const total = db.prepare(`SELECT COUNT(*) c FROM simulated_orders WHERE status!='cancelled'`).get().c;
    if (total < ESG_THRESHOLD) return { ok: false, status: 400, error: '累計模擬訂單未達 500 筆', total_orders: total };
    const rows = db.prepare(`SELECT e.*, r.total_distance_km, r.stop_order, r.driver_id FROM carbon_estimates e
      JOIN delivery_routes r ON r.id=e.route_id WHERE e.deleted_at IS NULL AND r.status='confirmed'`).all();
    let dist = 0, em = 0, red = 0, baseKg = 0, baseKm = 0;
    for (const x of rows) {
      dist += x.total_distance_km; em += x.estimated_emission_kg; red += x.reduction_kg; baseKg += x.baseline_emission_kg;
    }
    // Road-based baseline, one OSRM round-trip per order, in parallel.
    const baseParts = await Promise.all(rows.map((x) => baselineKmAsync({ stop_order: JSON.parse(x.stop_order), driver_id: x.driver_id })));
    baseKm = baseParts.reduce((s, v) => s + v, 0);
    // Part 6: midterm ESGReport.totalFuelSavedL = saved distance / fuel
    // factor (km/L), i.e. baseline fuel - actual fuel (same value).
    let kmPerL = 52;
    try { kmPerL = activeFactors().km_per_l; } catch (_) { /* keep 52 */ }
    const agg = { total_orders: total, total_distance_km: r6(dist), total_emission_kg: r6(em),
      total_reduction_kg: r6(red), saved_distance_km: r6(baseKm - dist), baseline_emission_kg: r6(baseKg),
      total_fuel_saved_l: r6((baseKm - dist) / kmPerL) };
    // Duplicate guard: if the latest report already has exactly these
    // aggregates, nothing new has been estimated since it — refuse to mint
    // another identical report (live had 510 identical copies).
    const latest = db.prepare(`SELECT * FROM esg_reports WHERE deleted_at IS NULL ORDER BY id DESC LIMIT 1`).get();
    if (latest && latest.total_orders === agg.total_orders && latest.total_distance_km === agg.total_distance_km
      && latest.total_emission_kg === agg.total_emission_kg && latest.total_reduction_kg === agg.total_reduction_kg
      && latest.saved_distance_km === agg.saved_distance_km
      && (latest.baseline_emission_kg ?? 0) === agg.baseline_emission_kg
      && (latest.total_fuel_saved_l ?? 0) === agg.total_fuel_saved_l) {
      return { ok: false, status: 409, error: `自上一份報告（${latest.report_no}）後沒有新的估算資料，內容完全相同，未重複產生`, report_no: latest.report_no };
    }
    // P1-5: totals are the sum of ALL estimated routes ever, not just the
    // period — the UI/.txt say so plainly. The period is therefore the span
    // from the earliest to the latest estimate (not "now": generation time is
    // not part of the data). Reduction rate = reduction / baseline, from the
    // report's own numbers (P1-6).
    const report = Report.create(db, { ...agg,
      period_start: rows.length ? rows.reduce((m, x) => (x.created_at < m ? x.created_at : m), rows[0].created_at) : null,
      period_end: rows.length ? rows.reduce((m, x) => (x.created_at > m ? x.created_at : m), rows[0].created_at) : null });
    return { ok: true, report };
  }
}
module.exports = new CarbonCalculator();
module.exports.CarbonCalculator = CarbonCalculator;
module.exports.ESG_THRESHOLD = ESG_THRESHOLD;
