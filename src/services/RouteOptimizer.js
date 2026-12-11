'use strict';
const db = require('../db');
const Matrix = require('../models/RoadNetworkMatrix');
const Route = require('../models/DeliveryRoute');
const Order = require('../models/SimulatedOrder');
const { fetchRoadRoute } = require('./osrm');

const ALGORITHM = 'nearest-neighbour TSP heuristic (最近鄰居法)';
const MIN_ORDERS = 5;
const FALLBACK_MS = 5000;
const FALLBACK_MAX_ORDERS = 12;
const GROUP_SIZE = 3;
const AVG_SPEED_KMH = 30; // simulated average urban scooter speed for duration_min (haversine fallback only)
const r3 = (x) => Math.round(x * 1000) / 1000;

class RouteOptimizer {
  /** Sequence Diagram 步驟 3–4：逐筆檢核訂單座標完整性。 */
  validateCoordinates(orders) {
    for (const o of orders) {
      for (const f of ['store_lat', 'store_lng', 'recipient_lat', 'recipient_lng']) {
        if (typeof o[f] !== 'number' || !Number.isFinite(o[f])) {
          throw Object.assign(new Error(`訂單 ${o.order_no || o.id} 缺少座標欄位 ${f}`), { status: 400 });
        }
      }
    }
    return true;
  }

  validateOrderBatch(orders) {
    if (!Array.isArray(orders) || orders.length < MIN_ORDERS) {
      throw Object.assign(new Error(`路徑規劃至少 5 筆訂單（目前 ${Array.isArray(orders) ? orders.length : 0} 筆）`), { status: 400 });
    }
    return this.validateCoordinates(orders);
  }

  /** haversine km, cached in road_network_matrix */
  getDistance(a, b) {
    const hit = Matrix.find(db, a, b);
    if (hit) return hit.distance_km;
    const d = Matrix.haversine(a, b);
    Matrix.save(db, a, b, d, (d / AVG_SPEED_KMH) * 60);
    return d;
  }

  /** Cache one OSRM leg (waypoint pair) so later lookups reuse the road distance. */
  _cacheLeg(a, b, distanceKm, durationMin) {
    try {
      if (!Matrix.find(db, a, b)) Matrix.save(db, a, b, distanceKm, durationMin);
    } catch (_) { /* cache is best-effort only */ }
  }

  /**
   * Road-following geometry + distance for an ordered stop list.
   * Falls back to the straight polyline through the stop points.
   * @returns {Promise<{geometry:Array<[number,number]>, road_following:boolean,
   *   distance_km:number|null, duration_min:number|null, legs:Array|null}>}
   */
  async routeGeometry(stops) {
    const pts = [];
    for (const s of stops) pts.push([s.store.lat, s.store.lng], [s.recipient.lat, s.recipient.lng]);
    const waypoints = [];
    for (const s of stops) waypoints.push({ lat: s.store.lat, lng: s.store.lng }, { lat: s.recipient.lat, lng: s.recipient.lng });
    try {
      const r = await fetchRoadRoute(waypoints);
      for (let i = 0; i + 1 < waypoints.length; i++) {
        const leg = r.legs[i];
        if (leg) this._cacheLeg(waypoints[i], waypoints[i + 1], leg.distance_km, leg.duration_min);
      }
      return { geometry: r.geometry, road_following: true, distance_km: r.distance_km, duration_min: r.duration_min, legs: r.legs };
    } catch (_) {
      return { geometry: pts, road_following: false, distance_km: null, duration_min: null, legs: null };
    }
  }

  async calculateOptimalRoutes(orders, driverId) {
    if (!orders.length) throw Object.assign(new Error('沒有訂單可規劃'), { status: 400 });
    const remaining = orders.slice();
    const first = remaining[0];
    let cur = { lat: first.store_lat, lng: first.store_lng };
    const order = [], stops = [];
    let total = 0;
    while (remaining.length) {
      // Nearest by the FULL leg cost of the order (cur -> store -> recipient),
      // not by cur -> recipient alone: a nearby recipient with a far-away store
      // is not actually cheap. Ordering still uses haversine (fast, cached);
      // the final distance comes from OSRM below.
      let bi = 0, bd = Infinity, best = null;
      remaining.forEach((o, i) => {
        const store = { lat: o.store_lat, lng: o.store_lng };
        const rec = { lat: o.recipient_lat, lng: o.recipient_lng };
        const cost = this.getDistance(cur, store) + this.getDistance(store, rec);
        if (cost < bd) { bd = cost; bi = i; best = { d1: this.getDistance(cur, store), d2: this.getDistance(store, rec) }; }
      });
      const o = remaining.splice(bi, 1)[0];
      const store = { lat: o.store_lat, lng: o.store_lng };
      const rec = { lat: o.recipient_lat, lng: o.recipient_lng };
      total += best.d1 + best.d2;
      order.push(o.id);
      stops.push({ seq: order.length, order_id: o.id, order_no: o.order_no,
        store: { name: o.store_name, ...store }, recipient: { name: o.recipient_name, ...rec },
        leg_distance_km: r3(best.d1 + best.d2) });
      cur = rec;
    }
    total = r3(total);
    // Road distance/geometry for the ordered stops (one OSRM call). On any
    // failure keep the haversine total and the straight polyline, flagged so
    // the UI can say 直線示意 instead of pretending it follows roads.
    const road = await this.routeGeometry(stops);
    let distanceKm = total, durationMin = Math.round((total / AVG_SPEED_KMH) * 60 * 10) / 10, roadFollowing = false;
    if (road.road_following) {
      distanceKm = road.distance_km;
      durationMin = road.duration_min;
      roadFollowing = true;
      // Per-stop leg distance from OSRM legs: stop j covers legs 2j-1 (prev
      // recipient -> store, j>0) and 2j (store -> recipient).
      stops.forEach((s, j) => {
        const legs = road.legs || [];
        const d = (legs[2 * j - 1]?.distance_km || 0) + (legs[2 * j]?.distance_km || 0);
        if (d > 0) s.leg_distance_km = r3(d);
      });
    }
    const route = Route.create(db, { driver_id: driverId ?? null, stop_order: order, total_distance_km: distanceKm });
    return { route_id: route.id, route_no: route.route_no, driver_id: route.driver_id, status: route.status,
      stop_order: order, total_distance_km: distanceKm, duration_min: durationMin, stops,
      geometry: road.geometry, road_following: roadFollowing,
      algorithm: ALGORITHM + (roadFollowing ? ' + OSRM 道路距離' : ' + 直線距離（道路服務暫時無法使用）') };
  }

  async applyFallbackClustering(orders, driverId, reason) {
    const routes = [];
    for (let i = 0; i < orders.length; i += GROUP_SIZE) {
      routes.push(await this.calculateOptimalRoutes(orders.slice(i, i + GROUP_SIZE), driverId));
    }
    return { fallback: true, reason, algorithm: ALGORITHM + ' + 分群備援 (每組最多 3 筆)', routes,
      total_distance_km: r3(routes.reduce((s, r) => s + r.total_distance_km, 0)) };
  }

  /** Entry point used by POST /api/routes/plan */
  async planRoutes(orders, driverId, forceFallback = false) {
    this.validateOrderBatch(orders);
    if (forceFallback) return this.applyFallbackClustering(orders, driverId, '使用者強制啟用備援 (force_fallback)');
    if (orders.length > FALLBACK_MAX_ORDERS) {
      return this.applyFallbackClustering(orders, driverId, `訂單數 ${orders.length} 超過 ${FALLBACK_MAX_ORDERS} 筆複雜度上限`);
    }
    const t0 = Date.now();
    const r = await this.calculateOptimalRoutes(orders, driverId);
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
    const out = Route.setStatus(db, id, 'confirmed');
    // Confirmed orders leave the pending pool so the same batch cannot be
    // planned a second time (live RT-001/RT-004 were the same 5 orders).
    for (const oid of r.stop_order) {
      const o = Order.get(db, oid);
      if (o && o.status === 'pending') { try { Order.update(db, oid, { status: 'assigned' }); } catch (_) {} }
    }
    return out;
  }

  /**
   * 取消路線（期中設計「取消轉為草稿」）：
   * 已確認的路線取消後退回草稿（可重新確認；其已指派訂單改回待處理，
   * 僅限仍為 assigned 者）；草稿路線取消後為已取消。
   */
  cancelRoute(id) {
    const r = Route.get(db, id);
    if (!r) throw Object.assign(new Error('找不到路線'), { status: 404 });
    if (r.status === 'cancelled') throw Object.assign(new Error('路線已取消'), { status: 400 });
    if (r.status === 'confirmed') {
      const out = Route.setStatus(db, id, 'draft');
      for (const oid of r.stop_order) {
        const o = Order.get(db, oid);
        if (o && o.status === 'assigned') { try { Order.update(db, oid, { status: 'pending' }); } catch (_) {} }
      }
      return out;
    }
    return Route.setStatus(db, id, 'cancelled');
  }
}
module.exports = new RouteOptimizer();
module.exports.RouteOptimizer = RouteOptimizer;
