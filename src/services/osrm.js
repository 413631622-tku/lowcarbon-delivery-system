'use strict';
// FOSSGIS OSRM 伺服器（https://routing.openstreetmap.de），免 API key。
// 本系統是機車外送，不能上國道高速公路與快速道路，因此使用其
// routed-bike（自行車）profile 作為機車路線近似：避開高速公路與
// 快速道路，走平面道路。這不是真正的機車 profile（見 README／
// AUDIT.md 第五部分）：可能走巷弄等自行車可通行的捷徑，也可能避開
// 部分機車可走的主要平面道路，僅為近似。
// 用途：把「直線距離／直線畫線」換成「沿平面道路行駛的距離／路線」。
// 路線規劃與碳排基準共用本模組，兩邊口徑一致、可比較。
// 沒有 SLA、可能限流或暫時不可用：任何失敗都由呼叫端退回 haversine 直線
// 計算並標示為直線示意，流程不會因此卡住。
// 失敗後 60 秒內不再重試（避免備援分群、基準計算連續等 5 秒逾時）。

const OSRM_URL = 'https://routing.openstreetmap.de/routed-bike/route/v1/driving';
const OSRM_TABLE_URL = 'https://routing.openstreetmap.de/routed-bike/table/v1/driving';
const USER_AGENT = 'lowcarbon-delivery-system/1.0 (SA final project, Group 12; simulated motorcycle delivery routing)';
const TIMEOUT_MS = 5000;
let downUntil = 0;

/**
 * @param {Array<{lat:number,lng:number}>} waypoints 依序經過的點
 * @returns {Promise<{distance_km:number, duration_min:number,
 *   geometry:Array<[number,number]>, legs:Array<{distance_km:number,duration_min:number}>,
 *   step_names:Array<string>}>}
 * geometry 為 [lat, lng] 陣列（Leaflet 可直接用）。
 * step_names 為各路段路名（驗證未走高速公路／快速道路用）。
 */
async function fetchRoadRoute(waypoints) {
  if (!Array.isArray(waypoints) || waypoints.length < 2) throw new Error('OSRM 需要至少 2 個點');
  if (Date.now() < downUntil) throw new Error('OSRM 暫時不可用（冷卻中）');
  const coords = waypoints.map((p) => `${p.lng},${p.lat}`).join(';');
  const url = `${OSRM_URL}/${coords}?overview=full&geometries=geojson&steps=true`;
  let res;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'User-Agent': USER_AGENT } });
  } catch (e) {
    downUntil = Date.now() + 60000;
    throw new Error(`OSRM 連線失敗：${e.message}`);
  }
  if (!res.ok) { downUntil = Date.now() + 60000; throw new Error(`OSRM HTTP ${res.status}`); }
  const j = await res.json().catch(() => ({}));
  const route = j.routes && j.routes[0];
  if (j.code !== 'Ok' || !route || !route.geometry || !Array.isArray(route.geometry.coordinates)) {
    downUntil = Date.now() + 60000;
    throw new Error(`OSRM 回傳異常：${j.code || '無路線'}`);
  }
  const stepNames = [];
  for (const leg of route.legs || []) {
    for (const step of leg.steps || []) {
      if (step.name) stepNames.push(step.name);
    }
  }
  return {
    distance_km: Math.round((route.distance / 1000) * 1000) / 1000,
    duration_min: Math.round((route.duration / 60) * 10) / 10,
    geometry: route.geometry.coordinates.map(([lng, lat]) => [lat, lng]),
    legs: (route.legs || []).map((l) => ({
      distance_km: Math.round((l.distance / 1000) * 1000) / 1000,
      duration_min: Math.round((l.duration / 60) * 10) / 10,
    })),
    step_names: stepNames,
  };
}

module.exports = { fetchRoadRoute, TIMEOUT_MS, OSRM_URL };

/**
 * Pairwise road-distance matrix (UC-01 RoadNetworkMatrix view) via the
 * FOSSGIS OSRM table service, same bike profile as route planning.
 * @param {Array<{lat:number,lng:number}>} points
 * @returns {Promise<Array<Array<number|null>>>} distances in km (null = no road)
 */
async function fetchDistanceMatrix(points) {
  if (!Array.isArray(points) || points.length < 2) throw new Error('路網矩陣需要至少 2 個點');
  if (Date.now() < downUntil) throw new Error('OSRM 暫時不可用（冷卻中）');
  const coords = points.map((p) => `${p.lng},${p.lat}`).join(';');
  const url = `${OSRM_TABLE_URL}/${coords}?annotations=distance`;
  let res;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'User-Agent': USER_AGENT } });
  } catch (e) {
    downUntil = Date.now() + 60000;
    throw new Error(`OSRM 連線失敗：${e.message}`);
  }
  if (!res.ok) { downUntil = Date.now() + 60000; throw new Error(`OSRM HTTP ${res.status}`); }
  const j = await res.json().catch(() => ({}));
  if (j.code !== 'Ok' || !Array.isArray(j.distances)) {
    downUntil = Date.now() + 60000;
    throw new Error(`OSRM 回傳異常：${j.code || '無矩陣'}`);
  }
  return j.distances.map((row) => row.map((m) => (m == null ? null : Math.round((m / 1000) * 1000) / 1000)));
}

module.exports.fetchDistanceMatrix = fetchDistanceMatrix;
module.exports.OSRM_TABLE_URL = OSRM_TABLE_URL;
