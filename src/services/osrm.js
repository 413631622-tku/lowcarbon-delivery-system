'use strict';
// OSRM 公開示範伺服器（https://router.project-osrm.org），免 API key。
// 用途：把「直線距離／直線畫線」換成「沿道路行駛的距離／路線」。
// 沒有 SLA、可能限流或暫時不可用：任何失敗都由呼叫端退回 haversine 直線
// 計算並標示為直線示意，流程不會因此卡住。
// 失敗後 60 秒內不再重試（避免備援分群、基準計算連續等 5 秒逾時）。

const OSRM_URL = 'https://router.project-osrm.org/route/v1/driving';
const TIMEOUT_MS = 5000;
let downUntil = 0;

/**
 * @param {Array<{lat:number,lng:number}>} waypoints 依序經過的點
 * @returns {Promise<{distance_km:number, duration_min:number,
 *   geometry:Array<[number,number]>, legs:Array<{distance_km:number,duration_min:number}>}>}
 * geometry 為 [lat, lng] 陣列（Leaflet 可直接用）。
 */
async function fetchRoadRoute(waypoints) {
  if (!Array.isArray(waypoints) || waypoints.length < 2) throw new Error('OSRM 需要至少 2 個點');
  if (Date.now() < downUntil) throw new Error('OSRM 暫時不可用（冷卻中）');
  const coords = waypoints.map((p) => `${p.lng},${p.lat}`).join(';');
  const url = `${OSRM_URL}/${coords}?overview=full&geometries=geojson`;
  let res;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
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
  return {
    distance_km: Math.round((route.distance / 1000) * 1000) / 1000,
    duration_min: Math.round((route.duration / 60) * 10) / 10,
    geometry: route.geometry.coordinates.map(([lng, lat]) => [lat, lng]),
    legs: (route.legs || []).map((l) => ({
      distance_km: Math.round((l.distance / 1000) * 1000) / 1000,
      duration_min: Math.round((l.duration / 60) * 10) / 10,
    })),
  };
}

module.exports = { fetchRoadRoute, TIMEOUT_MS };
