'use strict';
const express = require('express');
const db = require('../db');
const Order = require('../models/SimulatedOrder');
const Driver = require('../models/DeliveryDriver');
const Route = require('../models/DeliveryRoute');
const Matrix = require('../models/RoadNetworkMatrix');
const optimizer = require('../services/RouteOptimizer');
const calc = require('../services/CarbonCalculator');
const { fetchDistanceMatrix } = require('../services/osrm');
const router = express.Router();
const bad = (res, msg, s = 400) => res.status(s).json({ ok: false, error: msg });

router.post('/plan', async (req, res, next) => {
  try {
    const { order_ids, driver_id } = req.body || {};
    const force = req.body?.force_fallback === true || req.query.force_fallback === 'true';
    if (!Array.isArray(order_ids)) return bad(res, 'order_ids 必須為陣列（至少 5 筆訂單）');
    if (driver_id != null && !Driver.get(db, driver_id)) return bad(res, '找不到外送員', 404);
    const orders = [];
    for (const id of [...new Set(order_ids)]) {
      const o = Order.get(db, id);
      if (!o) return bad(res, `找不到訂單 ${id}`, 404);
      if (o.status === 'cancelled') return bad(res, `訂單 ${o.order_no} 已取消`);
      orders.push(o);
    }
    const result = await optimizer.planRoutes(orders, driver_id ?? null, force);
    // UC-04 (Part 6): auto carbon preview per planned route, shown with the
    // route before the dispatcher confirms or cancels-to-draft. The two
    // services stay decoupled — this handler (DispatchUI side) passes each
    // planned route to CarbonCalculator, as the midterm design prescribes.
    // Preview is computed, not persisted, so drafts never pollute totals.
    await Promise.all(result.routes.map(async (r) => {
      try {
        r.carbon_preview = await calc.previewRouteEmission({
          id: r.route_id, driver_id: r.driver_id, stop_order: r.stop_order,
          total_distance_km: r.total_distance_km,
        });
      } catch (e) {
        r.carbon_preview = null;
        r.carbon_preview_error = e.message;
      }
    }));
    res.json({ ok: true, ...result });
  } catch (e) { next(e); }
});

/**
 * UC-01 RoadNetworkMatrix view (Part 6): pairwise road distances between the
 * stops (store + recipient) of the selected orders, fetched live from the
 * FOSSGIS OSRM table service (same bike profile). The matrix is generated /
 * re-synced on demand and rendered; it is not stored or synced from an
 * external database. On OSRM failure, falls back to haversine straight-line
 * distances, labelled as such. Capped at 12 stops so the table stays
 * readable.
 */
router.post('/matrix', async (req, res, next) => {
  try {
    const ids = [...new Set(req.body?.order_ids || [])];
    if (!ids.length) return bad(res, '請先勾選訂單再產生路網距離矩陣');
    if (ids.length * 2 > 12) return bad(res, `路網矩陣最多顯示 12 個停靠點（6 筆訂單），目前勾選 ${ids.length} 筆，請減少勾選`);
    const stops = [];
    for (const id of ids) {
      const o = Order.get(db, id);
      if (!o) return bad(res, `找不到訂單 ${id}`, 404);
      stops.push({ label: `${o.order_no} 店家`, lat: o.store_lat, lng: o.store_lng });
      stops.push({ label: `${o.order_no} 收件人`, lat: o.recipient_lat, lng: o.recipient_lng });
    }
    try {
      const distances = await fetchDistanceMatrix(stops);
      res.json({ ok: true, source: 'osrm', road_following: true, stops, distances_km: distances });
    } catch (_) {
      const distances = stops.map((a) => stops.map((b) =>
        Math.round(Matrix.haversine(a, b) * 1000) / 1000));
      res.json({ ok: true, source: 'haversine', road_following: false, stops, distances_km: distances });
    }
  } catch (e) { next(e); }
});

router.get('/', (req, res) => {
  // List payloads strip the stored geometry (hundreds of points per route);
  // the detail endpoint below returns it.
  const routes = Route.list(db).map(({ geometry, ...rest }) => rest);
  res.json({ ok: true, routes });
});
router.get('/:id', (req, res, next) => {
  try {
    const r = Route.get(db, req.params.id);
    if (!r) return bad(res, '找不到路線', 404);
    const stops = r.stop_order.map((id, i) => {
      const o = Order.get(db, id);
      return o && { seq: i + 1, order_id: o.id, order_no: o.order_no,
        store: { name: o.store_name, lat: o.store_lat, lng: o.store_lng },
        recipient: { name: o.recipient_name, lat: o.recipient_lat, lng: o.recipient_lng } };
    }).filter(Boolean);
    // P1-4: return the geometry stored at plan time — never re-call OSRM here,
    // so the map a teacher opens later shows exactly what was planned.
    // Legacy rows (created before the geometry column) have no stored geometry:
    // fall back to the straight polyline through the stops, flagged as such.
    const geometry = r.geometry && r.geometry.length > 2 ? r.geometry
      : stops.flatMap((s) => [[s.store.lat, s.store.lng], [s.recipient.lat, s.recipient.lng]]);
    res.json({ ok: true, route: r, stops, geometry,
      road_following: r.geometry && r.geometry.length > 2 ? r.road_following : false });
  } catch (e) { next(e); }
});
router.post('/:id/confirm', async (req, res, next) => {
  try {
    const route = optimizer.confirmRoute(req.params.id);
    // UC-04 (Part 6): confirming automatically stores the carbon estimate
    // (the preview shown at plan time, persisted) — no manual click needed.
    // The manual 估算碳排 button remains for re-estimate after soft-delete.
    let estimate = null;
    try { estimate = await calc.estimateRouteEmission(route); } catch (_) { /* manual estimate still available */ }
    res.json({ ok: true, route, estimate });
  } catch (e) { next(e); }
});
router.post('/:id/cancel', (req, res, next) => {
  try { res.json({ ok: true, route: optimizer.cancelRoute(req.params.id) }); } catch (e) { next(e); }
});
module.exports = router;
