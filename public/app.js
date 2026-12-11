'use strict';
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let ME = null, ORDERS = [], DRIVERS = [], map = null, layer = null;

function show(text, ok = true) { const m = $('msg'); m.className = ok ? 'ok' : 'err'; m.textContent = text; }

async function api(method, url, body, label) {
  try {
    const r = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    if (r.status === 401 && !url.includes('/auth/')) { location.href = '/'; throw new Error('尚未登入'); }
    const j = await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }));
    if (!r.ok || j.ok === false) throw new Error(j.error || `HTTP ${r.status}`);
    if (label) show(`${label}：成功`);
    return j;
  } catch (e) { show(`${label || url} 失敗：${e.message}`, false); throw e; }
}
const safe = (fn) => (...a) => Promise.resolve(fn(...a)).catch(() => {});
const f6 = (x) => (x == null ? '' : Number(x).toFixed(4));

function table(el, heads, rows) {
  $(el).innerHTML = '<thead><tr>' + heads.map((h) => `<th>${h}</th>`).join('') + '</tr></thead><tbody>' +
    (rows.length ? rows.join('') : `<tr><td colspan="${heads.length}">無資料</td></tr>`) + '</tbody>';
}

// ---- tabs
$('tabs').onclick = (e) => {
  const t = e.target.dataset.t; if (!t) return;
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b === e.target));
  document.querySelectorAll('main section').forEach((s) => s.classList.toggle('active', s.id === t));
  ({ dash: loadDash, orders: loadOrders, drivers: loadDrivers, plan: loadPlan, carbon: loadCarbon, esg: loadEsg, factors: loadFactors })[t]();
  if (t === 'plan' && map) setTimeout(() => map.invalidateSize(), 50);
};
$('logout').onclick = async () => { await api('POST', '/api/auth/logout').catch(() => {}); location.href = '/'; };

// ---- dashboard
const loadDash = safe(async () => {
  const d = await api('GET', '/api/carbon/dashboard');
  const items = [['模擬訂單數', d.total_orders], ['路線數', d.total_routes], ['總距離 (km)', d.total_distance_km],
    ['總排放 (kgCO2e)', d.total_emission_kg], ['總減碳 (kgCO2e)', d.total_reduction_kg]];
  $('cards').innerHTML = items.map(([k, v]) => `<div class="card">${k}<b>${v}</b></div>`).join('');
  const e = (await api('GET', '/api/carbon/estimates')).estimates.slice(0, 5);
  table('recent', ['路線', '排放 kg', '基準 kg', '減碳 kg', '減碳率'],
    e.map((x) => `<tr><td>${esc(x.route_no)}</td><td>${x.estimated_emission_kg}</td><td>${x.baseline_emission_kg}</td><td>${x.reduction_kg}</td><td>${(x.reduction_rate * 100).toFixed(1)}%</td></tr>`));
});

// ---- orders
const loadOrders = safe(async () => {
  ORDERS = (await api('GET', '/api/orders')).orders;
  table('ot', ['ID', '單號', '店家', '店家座標', '收件人', '收件座標', '狀態', '操作'],
    ORDERS.map((o) => `<tr><td>${o.id}</td><td>${esc(o.order_no)}</td><td>${esc(o.store_name)}</td><td>${f6(o.store_lat)}, ${f6(o.store_lng)}</td>
      <td>${esc(o.recipient_name)}</td><td>${f6(o.recipient_lat)}, ${f6(o.recipient_lng)}</td><td>${o.status}</td>
      <td><button data-edit="${o.id}">編輯</button> <button data-del="${o.id}">刪除</button></td></tr>`));
});
const rr = (a, b) => (a + Math.random() * (b - a)).toFixed(6);
const clamp6 = (v, lo, hi) => Math.min(hi, Math.max(lo, v)).toFixed(6);
// Land-only box (Taipei city centre, same as seed.js): store random in the box,
// recipient within ~1.5 km of its own store — never an independent point in the sea.
$('o_rand').onclick = () => {
  const slat = parseFloat(rr(25.03, 25.10)), slng = parseFloat(rr(121.50, 121.58));
  $('o_slat').value = slat.toFixed(6); $('o_slng').value = slng.toFixed(6);
  $('o_rlat').value = clamp6(slat + (Math.random() - 0.5) * 0.03, 25.03, 25.10);
  $('o_rlng').value = clamp6(slng + (Math.random() - 0.5) * 0.03, 121.50, 121.58);
};
$('o_reset').onclick = () => { $('of').reset(); $('o_id').value = ''; $('o_save').textContent = '新增'; };
$('of').onsubmit = safe(async (e) => {
  e.preventDefault();
  const b = { store_name: $('o_sn').value, store_lat: parseFloat($('o_slat').value), store_lng: parseFloat($('o_slng').value),
    recipient_name: $('o_rn').value, recipient_lat: parseFloat($('o_rlat').value), recipient_lng: parseFloat($('o_rlng').value), status: $('o_st').value };
  const id = $('o_id').value;
  await api(id ? 'PUT' : 'POST', id ? `/api/orders/${id}` : '/api/orders', b, id ? '更新訂單' : '新增訂單');
  $('o_reset').click(); loadOrders();
});
$('ot').onclick = safe(async (e) => {
  const ed = e.target.dataset.edit, del = e.target.dataset.del;
  if (ed) {
    const o = ORDERS.find((x) => x.id == ed);
    $('o_id').value = o.id; $('o_sn').value = o.store_name; $('o_slat').value = o.store_lat; $('o_slng').value = o.store_lng;
    $('o_rn').value = o.recipient_name; $('o_rlat').value = o.recipient_lat; $('o_rlng').value = o.recipient_lng; $('o_st').value = o.status;
    $('o_save').textContent = '儲存修改'; show(`編輯訂單 ${o.order_no}`);
  }
  if (del && confirm('確定刪除此訂單？')) { await api('DELETE', `/api/orders/${del}`, null, '刪除訂單'); loadOrders(); }
});

// ---- drivers
const loadDrivers = safe(async () => {
  DRIVERS = (await api('GET', '/api/drivers')).drivers;
  table('dt', ['ID', '姓名', '電話', '車輛', '位置', '狀態', '操作'],
    DRIVERS.map((d) => `<tr><td>${d.id}</td><td>${esc(d.name)}</td><td>${esc(d.phone)}</td><td>${esc(d.vehicle)}</td><td>${f6(d.current_lat)}, ${f6(d.current_lng)}</td><td>${d.status}</td>
      <td><button data-del="${d.id}">刪除</button></td></tr>`));
});
const num = (v) => (v === '' ? null : parseFloat(v));
$('df').onsubmit = safe(async (e) => {
  e.preventDefault();
  await api('POST', '/api/drivers', { name: $('d_name').value, phone: $('d_phone').value, vehicle: $('d_veh').value,
    current_lat: num($('d_lat').value), current_lng: num($('d_lng').value), status: $('d_st').value }, '新增外送員');
  $('df').reset(); loadDrivers();
});
$('dt').onclick = safe(async (e) => {
  const id = e.target.dataset.del;
  if (id && confirm('確定刪除？')) { await api('DELETE', `/api/drivers/${id}`, null, '刪除外送員'); loadDrivers(); }
});

// ---- plan
let LAST = null;
const loadPlan = safe(async () => {
  ORDERS = (await api('GET', '/api/orders')).orders;
  DRIVERS = (await api('GET', '/api/drivers')).drivers;
  $('p_driver').innerHTML = DRIVERS.map((d) => `<option value="${d.id}">${esc(d.name)} (${d.status})</option>`).join('');
  const pend = ORDERS.filter((o) => o.status === 'pending');
  table('pt', ['選取', '單號', '店家', '收件人'],
    pend.map((o) => `<tr><td><input type="checkbox" class="pick" value="${o.id}"></td><td>${esc(o.order_no)}</td><td>${esc(o.store_name)}</td><td>${esc(o.recipient_name)}</td></tr>`));
  initMap();
});
function initMap() {
  if (map || typeof L === 'undefined') { if (typeof L === 'undefined') show('Leaflet 地圖載入失敗（需要網路連線載入 CDN）', false); return; }
  map = L.map('map').setView([25.065, 121.54], 13);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '&copy; OpenStreetMap' }).addTo(map);
  layer = L.layerGroup().addTo(map);
}
$('pf').onsubmit = safe(async (e) => {
  e.preventDefault();
  const ids = [...document.querySelectorAll('.pick:checked')].map((c) => Number(c.value));
  const driver_id = $('p_driver').value ? Number($('p_driver').value) : null;
  const res = await api('POST', '/api/routes/plan', { order_ids: ids, driver_id, force_fallback: $('p_force').checked }, '路徑規劃');
  LAST = res; renderPlan(res);
});
function renderPlan(res) {
  let h = `<p>演算法：${esc(res.algorithm)}　總距離：<b>${res.total_distance_km} km</b></p>`;
  if (res.fallback) h += `<div class="notice">⚠ 已啟用備援分群：${esc(res.reason)}（每組最多 3 筆）</div>`;
  h += res.routes.map((r) => `<div>路線 ${esc(r.route_no)}（${r.total_distance_km} km，狀態 ${r.status}）
    <button data-confirm="${r.route_id}">確認</button> <button data-cancel="${r.route_id}">取消</button></div>`).join('');
  $('plan_info').innerHTML = h;
  if (!layer) return;
  layer.clearLayers();
  const colors = ['#d62728', '#1f77b4', '#2ca02c', '#9467bd', '#ff7f0e', '#8c564b'];
  const all = [];
  res.routes.forEach((r, ri) => {
    const pts = [];
    r.stops.forEach((s) => {
      pts.push([s.store.lat, s.store.lng], [s.recipient.lat, s.recipient.lng]);
      L.marker([s.recipient.lat, s.recipient.lng], { icon: L.divIcon({ className: '', html: `<div style="background:${colors[ri % 6]};color:#fff;border-radius:50%;width:24px;height:24px;text-align:center;line-height:24px;font-weight:bold">${s.seq}</div>` }) })
        .bindPopup(`#${s.seq} ${esc(s.order_no)} 收件：${esc(s.recipient.name)}`).addTo(layer);
      L.circleMarker([s.store.lat, s.store.lng], { radius: 5, color: '#333' }).bindPopup(`店家 ${esc(s.store.name)}`).addTo(layer);
    });
    L.polyline(pts, { color: colors[ri % 6] }).addTo(layer); all.push(...pts);
  });
  if (all.length) { map.invalidateSize(); map.fitBounds(all, { padding: [30, 30] }); }
}
$('plan_info').onclick = safe(async (e) => {
  const c = e.target.dataset.confirm, x = e.target.dataset.cancel;
  if (c) await api('POST', `/api/routes/${c}/confirm`, null, '確認路線');
  if (x) await api('POST', `/api/routes/${x}/cancel`, null, '取消路線');
});

// ---- carbon
const loadCarbon = safe(async () => {
  const routes = (await api('GET', '/api/routes')).routes;
  table('rt', ['路線', '外送員', '訂單', '距離 km', '狀態', '操作'],
    routes.map((r) => `<tr><td>${esc(r.route_no)}</td><td>${r.driver_id ?? ''}</td><td>${r.stop_order.length}</td><td>${r.total_distance_km}</td><td>${r.status}</td>
      <td>${r.status !== 'cancelled' ? `<button data-est="${r.id}">估算碳排</button>` : ''}</td></tr>`));
  const es = (await api('GET', '/api/carbon/estimates')).estimates;
  table('et', ['路線', '油耗 L', '基準 kg', '排放 kg', '減碳 kg', '減碳率', '操作'],
    es.map((x) => `<tr><td>${esc(x.route_no)}</td><td>${x.fuel_used_l}</td><td>${x.baseline_emission_kg}</td><td>${x.estimated_emission_kg}</td><td>${x.reduction_kg}</td>
      <td>${(x.reduction_rate * 100).toFixed(1)}%</td><td><button data-del="${x.id}">刪除(軟刪除)</button></td></tr>`));
});
$('carbon').onclick = safe(async (e) => {
  if (e.target.dataset.est) { await api('POST', '/api/carbon/estimate', { route_id: Number(e.target.dataset.est) }, '碳排估算'); loadCarbon(); }
  if (e.target.dataset.del) { await api('DELETE', `/api/carbon/estimates/${e.target.dataset.del}`, null, '刪除估算'); loadCarbon(); }
});

// ---- ESG
const loadEsg = safe(async () => {
  const d = await api('GET', '/api/carbon/dashboard');
  $('esg_n').textContent = d.total_orders; $('esg_p').value = Math.min(500, d.total_orders);
  $('esg_gen').disabled = ME.role !== 'admin';
  const rs = (await api('GET', '/api/esg/reports')).reports;
  table('gt', ['報告編號', '訂單數', '總距離', '總排放', '總減碳', '節省距離', '操作'],
    rs.map((r) => `<tr><td>${esc(r.report_no)}</td><td>${r.total_orders}</td><td>${r.total_distance_km}</td><td>${r.total_emission_kg}</td><td>${r.total_reduction_kg}</td><td>${r.saved_distance_km}</td>
      <td><button data-view="${r.id}">詳情</button> <button data-del="${r.id}">刪除(軟刪除)</button></td></tr>`));
});
$('esg_gen').onclick = safe(async () => { await api('POST', '/api/esg/generate', null, '產生 ESG 報告'); loadEsg(); });
$('esg').onclick = safe(async (e) => {
  if (e.target.dataset.view) $('gd').textContent = JSON.stringify((await api('GET', `/api/esg/reports/${e.target.dataset.view}`, null, '讀取報告')).report, null, 2);
  if (e.target.dataset.del) { await api('DELETE', `/api/esg/reports/${e.target.dataset.del}`, null, '刪除報告'); loadEsg(); }
});

// ---- factors
const loadFactors = safe(async () => {
  const fs = (await api('GET', '/api/factors')).factors;
  table('ft', ['ID', '名稱', '數值', '單位', '來源', '生效日', '啟用'],
    fs.map((f) => `<tr><td>${f.id}</td><td>${esc(f.name)}</td><td>${f.factor_value}</td><td>${esc(f.unit)}</td><td>${esc(f.source)}</td><td>${f.effective_date}</td><td>${f.is_active ? '是' : '否'}</td></tr>`));
});

(async () => {
  try {
    ME = (await api('GET', '/api/auth/me')).user;
    $('who').textContent = `${ME.username}（${ME.role === 'admin' ? '管理員' : '一般使用者'}）`;
    loadDash();
  } catch (_) { location.href = '/'; }
})();
