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
router.get('/', (req, res) => res.json({ ok: true, routes: Route.list(db) }));
router.get('/:id', async (req, res, next) => {
  try {
    const r = Route.get(db, req.params.id);
    if (!r) return bad(res, '找不到路線', 404);
    const stops = r.stop_order.map((id, i) => {
      const o = Order.get(db, id);
      return o && { seq: i + 1, order_id: o.id, order_no: o.order_no,
        store: { name: o.store_name, lat: o.store_lat, lng: o.store_lng },
        recipient: { name: o.recipient_name, lat: o.recipient_lat, lng: o.recipient_lng } };
    }).filter(Boolean);
    const geo = await optimizer.routeGeometry(stops);
    res.json({ ok: true, route: r, stops, geometry: geo.geometry, road_following: geo.road_following });
  } catch (e) { next(e); }
});
router.post('/:id/confirm', (req, res) => res.json({ ok: true, route: optimizer.confirmRoute(req.params.id) }));
router.post('/:id/cancel', (req, res) => res.json({ ok: true, route: optimizer.cancelRoute(req.params.id) }));
module.exports = router;
