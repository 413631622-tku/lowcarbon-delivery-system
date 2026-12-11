'use strict';
const express = require('express');
const db = require('../db');
const Order = require('../models/SimulatedOrder');
const Driver = require('../models/DeliveryDriver');
const Route = require('../models/DeliveryRoute');
const optimizer = require('../services/RouteOptimizer');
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
    res.json({ ok: true, ...result });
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
router.post('/:id/confirm', (req, res) => res.json({ ok: true, route: optimizer.confirmRoute(req.params.id) }));
router.post('/:id/cancel', (req, res) => res.json({ ok: true, route: optimizer.cancelRoute(req.params.id) }));
module.exports = router;
