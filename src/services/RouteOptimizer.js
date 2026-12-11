'use strict';
const db = require('../db');
const Matrix = require('../models/RoadNetworkMatrix');
const Route = require('../models/DeliveryRoute');

const ALGORITHM = 'nearest-neighbour TSP heuristic (最近鄰居法)';
const MIN_ORDERS = 5;
const FALLBACK_MS = 5000;
const FALLBACK_MAX_ORDERS = 12;
const GROUP_SIZE = 3;
const AVG_SPEED_KMH = 30; // simulated average urban scooter speed for duration_min

class RouteOptimizer {
  validateOrderBatch(orders) {
    if (!Array.isArray(orders) || orders.length < MIN_ORDERS) {
      throw Object.assign(new Error(`路徑規劃至少 5 筆訂單（目前 ${Array.isArray(orders) ? orders.length : 0} 筆）`), { status: 400 });
    }
    for (const o of orders) {
      for (const f of ['store_lat', 'store_lng', 'recipient_lat', 'recipient_lng']) {
        if (typeof o[f] !== 'number' || !Number.isFinite(o[f])) {
          throw Object.assign(new Error(`訂單 ${o.order_no || o.id} 缺少座標欄位 ${f}`), { status: 400 });
        }
      }
    }
    return true;
  }

  /** haversine km, cached in road_network_matrix */
  getDistance(a, b) {
    const hit = Matrix.find(db, a, b);
    if (hit) return hit.distance_km;
    const d = Matrix.haversine(a, b);
    Matrix.save(db, a, b, d, (d / AVG_SPEED_KMH) * 60);
    return d;
  }

  calculateOptimalRoutes(orders, driverId) {
    if (!orders.length) throw Object.assign(new Error('沒有訂單可規劃'), { status: 400 });
    const remaining = orders.slice();
    const first = remaining[0];
    let cur = { lat: first.store_lat, lng: first.store_lng };
    const order = [], stops = [];
    let total = 0;
    while (remaining.length) {
      let bi = 0, bd = Infinity;
      remaining.forEach((o, i) => {
        const d = this.getDistance(cur, { lat: o.recipient_lat, lng: o.recipient_lng });
        if (d < bd) { bd = d; bi = i; }
      });
      const o = remaining.splice(bi, 1)[0];
      const store = { lat: o.store_lat, lng: o.store_lng };
      const rec = { lat: o.recipient_lat, lng: o.recipient_lng };
      const d1 = this.getDistance(cur, store), d2 = this.getDistance(store, rec);
      total += d1 + d2;
      order.push(o.id);
      stops.push({ seq: order.length, order_id: o.id, order_no: o.order_no,
        store: { name: o.store_name, ...store }, recipient: { name: o.recipient_name, ...rec },
        leg_distance_km: d1 + d2 });
      cur = rec;
    }
    total = Math.round(total * 1000) / 1000;
    const route = Route.create(db, { driver_id: driverId ?? null, stop_order: order, total_distance_km: total });
    return { route_id: route.id, route_no: route.route_no, driver_id: route.driver_id, status: route.status,
      stop_order: order, total_distance_km: total, stops, algorithm: ALGORITHM };
  }

  applyFallbackClustering(orders, driverId, reason) {
    const routes = [];
    for (let i = 0; i < orders.length; i += GROUP_SIZE) {
      routes.push(this.calculateOptimalRoutes(orders.slice(i, i + GROUP_SIZE), driverId));
    }
    return { fallback: true, reason, algorithm: ALGORITHM + ' + 分群備援 (每組最多 3 筆)', routes,
      total_distance_km: Math.round(routes.reduce((s, r) => s + r.total_distance_km, 0) * 1000) / 1000 };
  }

  /** Entry point used by POST /api/routes/plan */
  planRoutes(orders, driverId, forceFallback = false) {
    this.validateOrderBatch(orders);
    if (forceFallback) return this.applyFallbackClustering(orders, driverId, '使用者強制啟用備援 (force_fallback)');
    if (orders.length > FALLBACK_MAX_ORDERS) {
      return this.applyFallbackClustering(orders, driverId, `訂單數 ${orders.length} 超過 ${FALLBACK_MAX_ORDERS} 筆複雜度上限`);
    }
    const t0 = Date.now();
    const r = this.calculateOptimalRoutes(orders, driverId);
    if (Date.now() - t0 > FALLBACK_MS) {
      Route.remove(db, r.route_id);
      return this.applyFallbackClustering(orders, driverId, '路徑計算超過 5 秒');
    }
    return { fallback: false, algorithm: r.algorithm, routes: [r], total_distance_km: r.total_distance_km };
  }

  confirmRoute(id) {
    const r = Route.get(db, id);
    if (!r) throw Object.assign(new Error('找不到路線'), { status: 404 });
    if (r.status !== 'draft') throw Object.assign(new Error(`僅草稿路線可確認（目前狀態：${r.status}）`), { status: 400 });
    return Route.setStatus(db, id, 'confirmed');
  }

  cancelRoute(id) {
    const r = Route.get(db, id);
    if (!r) throw Object.assign(new Error('找不到路線'), { status: 404 });
    if (r.status === 'cancelled') throw Object.assign(new Error('路線已取消'), { status: 400 });
    return Route.setStatus(db, id, 'cancelled');
  }
}
module.exports = new RouteOptimizer();
module.exports.RouteOptimizer = RouteOptimizer;
