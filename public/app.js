'use strict';
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const STATUS_ZH = { pending: '待處理', assigned: '已指派', delivered: '已送達', cancelled: '已取消',
  available: '可用', busy: '忙碌', offline: '離線', draft: '草稿', confirmed: '已確認' };
const STATUS_PILL = { pending: 'pending', assigned: 'assigned', delivered: 'delivered', cancelled: 'cancelled',
  available: 'available', busy: 'busy', offline: 'offline', draft: 'draft', confirmed: 'confirmed' };
const zh = (s) => STATUS_ZH[s] || s;
const pill = (s) => `<span class="pill pill-${STATUS_PILL[s] || 'draft'}">${esc(zh(s))}</span>`;
const fmtTW = (iso) => { try { return new Date(iso).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }); } catch (_) { return iso || ''; } };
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

function switchTab(t) {
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.t === t));
  document.querySelectorAll('main section').forEach((s) => s.classList.toggle('active', s.id === t));
  ({ dash: loadDash, orders: loadOrders, drivers: loadDrivers, plan: loadPlan, carbon: loadCarbon, esg: loadEsg, factors: loadFactors })[t]();
  if (t === 'plan' && map) setTimeout(() => map.invalidateSize(), 50);
}
// ---- tabs
$('tabs').onclick = (e) => { const t = e.target.dataset.t; if (t) switchTab(t); };
$('logout').onclick = async () => { await api('POST', '/api/auth/logout').catch(() => {}); location.href = '/'; };

// ---- dashboard
const loadDash = safe$('f_reset').onclick = () => { $('ff').reset(); $('f_id').value = ''; $('f_save').textContent = '新增係數'; };
$('ff').onsubmit = safe(async (e) => {
  e.preventDefault();
  const b = { name: $('f_name').value, factor_value: parseFloat($('f_value').value), unit: $('f_unit').value,
    source: $('f_source').value, effective_date: $('f_date').value, is_active: Number($('f_active').value) };
  const id = $('f_id').value;
  await api(id ? 'PUT' : 'POST', id ? `/api/factors/${id}` : '/api/factors', b, id ? '更新碳排係數' : '新增碳排係數');
  $('f_reset').click(); loadFactors();
});
$('ft').onclick = safe(async (e) => {
  const ed = e.target.dataset.fedit;
  if (!ed) return;
  const f = FACTORS.find((x) => x.id == ed);
  $('f_id').value = f.id; $('f_name').value = f.name; $('f_value').value = f.factor_value;
  $('f_unit').value = f.unit; $('f_source').value = f.source; $('f_date').value = f.effective_date;
  $('f_active').value = String(f.is_active); $('f_save').textContent = '儲存修改';
  show(`編輯碳排係數 ${f.name}`);
});

(async () => {
  const d = await api('GET', '/api/carbon/dashboard');
  const card = (label, v, unit, kind) => `<div class="card${kind ? ' card-' + kind : ''}${kind === 'reduction' ? ' hero-reduction' : ''}"><span class="card-label">${label}</span><b>${v} <span class="unit">${unit}</span></b></div>`;
  $('cards').innerHTML =
    card('總減碳', d.total_reduction_kg, 'kgCO₂e', 'reduction') +
    card('總排放', d.total_emission_kg, 'kgCO₂e', 'emission') +
    card('總距離', d.total_distance_km, 'km') +
    card('路線數', d.total_routes, '條') +
    card('模擬訂單數', d.total_orders, '筆');
  const e = (await api('GET', '/api/carbon/estimates')).estimates.slice(0, 5);
  table('recent', ['路線', '排放', '基準', '減碳', '減碳率'],
    e.map((x) => `<tr><td>${esc(x.route_no)}</td><td>${x.estimated_emission_kg} kg</td><td>${x.baseline_emission_kg} kg</td><td>${x.reduction_kg} kg</td><td>${(x.reduction_rate * 100).toFixed(1)} %</td></tr>`));
});

// ---- one-click demo: pick 5 random pending -> plan -> confirm -> estimate
function demoStep(n, state) {
  document.querySelectorAll('#demo_steps span').forEach((s) => {
    const i = Number(s.dataset.s);
    s.classList.toggle('done', i < n || (state === 'done' && i <= n));
    s.classList.toggle('doing', state === 'doing' && i === n);
    if (state === 'idle') s.classList.remove('done', 'doing');
  });
}
$('demo_btn').onclick = safe(async () => {
  const btn = $('demo_btn'); btn.disabled = true; demoStep(1, 'doing');
  try {
    const orders = (await api('GET', '/api/orders')).orders.filter((o) => o.status === 'pending');
    if (orders.length < 5) throw new Error(`待處理訂單不足 5 筆（目前 ${orders.length} 筆）。管理員可在「訂單管理」按「重置待處理訂單」補充到 50 筆。`);
    const pick = [...orders].sort(() => Math.random() - 0.5).slice(0, 5);
    const drivers = (await api('GET', '/api/drivers')).drivers;
    const driver = drivers.find((d) => d.status === 'available') || drivers[0];
    demoStep(2, 'doing');
    const plan = await api('POST', '/api/routes/plan', { order_ids: pick.map((o) => o.id), driver_id: driver ? driver.id : null });
    const results = [];
    for (const r of plan.routes) {
      demoStep(3, 'doing');
      await api('POST', `/api/routes/${r.route_id}/confirm`);
      demoStep(4, 'doing');
      const est = await api('POST', '/api/carbon/estimate', { route_id: r.route_id });
      results.push({ route_no: r.route_no, km: r.total_distance_km, em: est.estimate.estimated_emission_kg, red: est.estimate.reduction_kg, rate: est.estimate.reduction_rate });
    }
    demoStep(4, 'done');
    $('demo_result').innerHTML = '<div class="report-card"><h3>示範完成</h3>' + results.map((x) =>
      `<p>路線 ${esc(x.route_no)}：${x.km} km，排放 ${x.em} kg，減碳 ${x.red} kg（${(x.rate * 100).toFixed(1)}%）</p>`).join('') +
      '<p class="hint">詳細路線請到「路徑規劃」查看地圖；估算明細請到「碳排估算」。</p></div>';
    loadDash();
  } catch (e) { demoStep(1, 'idle'); show(`一鍵示範失敗：${e.message}`, false); }
  btn.disabled = false;
});

// ---- orders: search + status filter + pagination (20/page)
let OQ = '', OFST = '', OPAGE = 1; const OPER = 20;
function filteredOrders() {
  const q = OQ.trim();
  return ORDERS.filter((o) => (!OFST || o.status === OFST) &&
    (!q || o.order_no.includes(q) || o.store_name.includes(q) || o.recipient_name.includes(q)));
}
function renderOrders() {
  const list = filteredOrders();
  const pages = Math.max(1, Math.ceil(list.length / OPER));
  OPAGE = Math.min(OPAGE, pages);
  const slice = list.slice((OPAGE - 1) * OPER, OPAGE * OPER);
  table('ot', ['ID', '單號', '店家', '店家座標', '收件人', '收件座標', '狀態', '操作'],
    slice.map((o) => `<tr><td>${o.id}</td><td>${esc(o.order_no)}</td><td>${esc(o.store_name)}</td><td>${f6(o.store_lat)}, ${f6(o.store_lng)}</td>
      <td>${esc(o.recipient_name)}</td><td>${f6(o.recipient_lat)}, ${f6(o.recipient_lng)}</td><td>${pill(o.status)}</td>
      <td><button data-edit="${o.id}">編輯</button> <button data-del="${o.id}">刪除</button></td></tr>`));
  $('o_count').textContent = `共 ${list.length} 筆（全部 ${ORDERS.length} 筆）`;
  $('o_pinfo').textContent = `第 ${OPAGE} / ${pages} 頁`;
  $('o_prev').disabled = OPAGE <= 1; $('o_next').disabled = OPAGE >= pages;
}
const loadOrders = safe(async () => {
  ORDERS = (await api('GET', '/api/orders')).orders;
  $('o_reset_pending').style.display = ME && ME.role === 'admin' ? '' : 'none';
  renderOrders();
});
$('o_reset_pending').onclick = safe(async () => {
  if (!confirm('將待處理訂單補充到 50 筆（放回已放棄路線的訂單，不足時改回最早的已送達訂單；不會刪除估算或報告）？')) return;
  const r = await api('POST', '/api/orders/reset-pending', { target: 50 }, '重置待處理訂單');
  $('o_reset_result').textContent = `已補充：放回已指派 ${r.reset_assigned} 筆、改回已送達 ${r.reset_delivered} 筆，待處理共 ${r.pending_total} 筆。`;
  loadOrders();
});
$('o_q').oninput = (e) => { OQ = e.target.value; OPAGE = 1; renderOrders(); };
$('o_fst').onchange = (e) => { OFST = e.target.value; OPAGE = 1; renderOrders(); };
$('o_prev').onclick = () => { OPAGE--; renderOrders(); };
$('o_next').onclick = () => { OPAGE++; renderOrders(); };
const rr = (a, b) => (a + Math.random() * (b - a)).toFixed(6);
const clamp6 = (v, lo, hi) => Math.min(hi, Math.max(lo, v)).toFixed(6);
// Urban-grid-only areas (same three rectangles as seed.js): store random in
// one flat city grid, recipient within ~1.5 km and clamped into the same
// rectangle — never a mountain/park/river point OSRM cannot reach.
const URBAN_AREAS = [
  { lat: [25.045, 25.068], lng: [121.512, 121.535] }, // Zhongshan/Datong
  { lat: [25.040, 25.058], lng: [121.540, 121.570] }, // Songshan/Zhongxiao
  { lat: [25.035, 25.050], lng: [121.530, 121.565] }, // Da'an/Xinyi
];
$('o_rand').onclick = () => {
  const area = URBAN_AREAS[Math.floor(Math.random() * URBAN_AREAS.length)];
  const slat = parseFloat(rr(...area.lat)), slng = parseFloat(rr(...area.lng));
  $('o_slat').value = slat.toFixed(6); $('o_slng').value = slng.toFixed(6);
  $('o_rlat').value = clamp6(slat + (Math.random() - 0.5) * 0.024, ...area.lat);
  $('o_rlng').value = clamp6(slng + (Math.random() - 0.5) * 0.024, ...area.lng);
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
    DRIVERS.map((d) => `<tr><td>${d.id}</td><td>${esc(d.name)}</td><td>${esc(d.phone)}</td><td>${esc(d.vehicle)}</td><td>${f6(d.current_lat)}, ${f6(d.current_lng)}</td><td>${pill(d.status)}</td>
      <td><button data-edit="${d.id}">編輯</button> <button data-del="${d.id}">刪除</button></td></tr>`));
});
const num = (v) => (v === '' ? null : parseFloat(v));
$('d_reset').onclick = () => { $('df').reset(); $('d_id').value = ''; $('d_veh').value = '燃油機車'; $('d_save').textContent = '新增外送員'; };
$('df').onsubmit = safe(async (e) => {
  e.preventDefault();
  const b = { name: $('d_name').value, phone: $('d_phone').value, vehicle: $('d_veh').value,
    current_lat: num($('d_lat').value), current_lng: num($('d_lng').value), status: $('d_st').value };
  const id = $('d_id').value;
  await api(id ? 'PUT' : 'POST', id ? `/api/drivers/${id}` : '/api/drivers', b, id ? '更新外送員' : '新增外送員');
  $('d_reset').click(); loadDrivers();
});
$('dt').onclick = safe(async (e) => {
  const ed = e.target.dataset.edit, id = e.target.dataset.del;
  if (ed) {
    const d = DRIVERS.find((x) => x.id == ed);
    $('d_id').value = d.id; $('d_name').value = d.name; $('d_phone').value = d.phone || '';
    $('d_veh').value = d.vehicle || ''; $('d_lat').value = d.current_lat ?? ''; $('d_lng').value = d.current_lng ?? '';
    $('d_st').value = d.status; $('d_save').textContent = '儲存修改'; show(`編輯外送員 ${d.name}`);
  }
  if (id && confirm('確定刪除？')) { await api('DELETE', `/api/drivers/${id}`, null, '刪除外送員'); loadDrivers(); }
});

// ---- plan (map-first)
let LAST = null;
const loadPlan = safe(async () => {
  ORDERS = (await api('GET', '/api/orders')).orders;
  DRIVERS = (await api('GET', '/api/drivers')).drivers;
  $('p_driver').innerHTML = DRIVERS.map((d) => `<option value="${d.id}">${esc(d.name)}（${zh(d.status)}）${d.status === 'busy' ? ' — 忙碌，建議選可用者' : ''}</option>`).join('');
  const avail = DRIVERS.find((d) => d.status === 'available');
  if (avail) $('p_driver').value = String(avail.id);
  const pend = ORDERS.filter((o) => o.status === 'pending');
  table('pt', ['選取', '單號', '店家', '收件人'],
    pend.map((o) => `<tr><td><input type="checkbox" class="pick" value="${o.id}"></td><td>${esc(o.order_no)}</td><td>${esc(o.store_name)}</td><td>${esc(o.recipient_name)}</td></tr>`));
  updatePickCount();
  initMap();
});
function updatePickCount() {
  const n = document.querySelectorAll('.pick:checked').length;
  $('p_count').textContent = `已選 ${n} 筆（至少 5 筆）`;
}
$('pt').addEventListener('change', updatePickCount);
$('p_rand').onclick = () => {
  const boxes = [...document.querySelectorAll('.pick')].sort(() => Math.random() - 0.5);
  boxes.forEach((b) => { b.checked = false; });
  boxes.slice(0, 5).forEach((b) => { b.checked = true; });
  updatePickCount(); show('已隨機選取 5 筆待處理訂單');
};
$('p_clear').onclick = () => { document.querySelectorAll('.pick:checked').forEach((b) => { b.checked = false; }); updatePickCount(); };
$('p_matrix').onclick = safe(async () => {
  const ids = [...document.querySelectorAll('.pick:checked')].map((c) => Number(c.value));
  if (!ids.length) { show('請先勾選訂單再產生路網距離矩陣', false); return; }
  const r = await api('POST', '/api/routes/matrix', { order_ids: ids }, '產生／同步路網距離矩陣');
  const head = '<tr><th>停靠點＼停靠點</th>' + r.stops.map((st) => `<th>${esc(st.label)}</th>`).join('') + '</tr>';
  const body = r.stops.map((st, i) => `<tr><th>${esc(st.label)}</th>` +
    r.distances_km[i].map((d) => `<td>${d == null ? '—' : d}</td>`).join('') + '</tr>').join('');
  $('matrix_box').innerHTML = `<h3>路網距離矩陣（km）</h3>
    <p class="hint">${r.road_following
      ? '來源：OSRM 平面道路距離（機車路線近似，避開高速公路與快速道路），即時產生／同步，未儲存於資料庫。'
      : '⚠ 道路服務暫時無法使用，以下為直線距離（haversine），非道路距離。'}</p>
    <div class="tscroll"><table class="matrix">${head}${body}</table></div>`;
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
function renderPlanInfo(res) {
  let h = `<p>演算法：${esc(res.algorithm)}　總距離：<b>${res.total_distance_km} km</b></p>`;
  if (res.fallback) h += `<div class="notice">⚠ 已啟用備援分群：${esc(res.reason)}（每組最多 3 筆）</div>`;
  h += res.routes.map((r) => {
    const badge = r.road_following === false
      ? `<span class="road-badge straight">直線示意（道路服務暫時無法使用）</span>`
      : `<span class="road-badge">機車路線：沿平面道路行駛，避開高速公路與快速道路（OSRM）</span>`;
    let line = `<div>路線 ${esc(r.route_no)}（${r.total_distance_km} km，狀態 ${pill(r.status)}） ${badge}${r.driver_leg_km ? ` <span class="hint">含外送員前往第一家店 ${r.driver_leg_km} km</span>` : ''}`;
    // UC-04: carbon preview auto-computed at plan time, shown BEFORE the
    // dispatcher decides 確認派單 / 取消草稿 (not yet stored while draft).
    if (r.carbon_preview) {
      const c = r.carbon_preview;
      line += `<div class="carbon-preview">碳排預覽（自動估算，確認派單後儲存）：排放 <b>${c.estimated_emission_kg} kgCO₂e</b>，基準 ${c.baseline_emission_kg} kgCO₂e（基準距離 ${c.baseline_distance_km} km），減碳 <b>${c.reduction_kg} kgCO₂e（${(c.reduction_rate * 100).toFixed(1)}%）</b>，油耗 ${c.fuel_used_l} L</div>`;
    } else if (r.carbon_preview_error) {
      line += `<div class="hint">碳排預覽暫時無法計算：${esc(r.carbon_preview_error)}</div>`;
    }
    if (r.status === 'draft') line += ` <button data-confirm="${r.route_id}" class="primary">確認派單</button> <button data-cancel="${r.route_id}">取消草稿</button>`;
    else if (r.status === 'confirmed') line += ` <span class="hint">已確認派單，碳排估算已自動儲存（見「碳排估算」頁）。</span> <button data-cancel="${r.route_id}">取消派單（轉草稿）</button>`;
    else line += ` <span class="hint">已取消</span>`;
    return line + '</div>';
  }).join('');
  $('plan_info').innerHTML = h;
  $('plan_legend').innerHTML = '<b>圖例</b>' +
    '<div class="legend-item"><span class="dot-rec">1</span> 收件人（紅色數字＝停靠順序）</div>' +
    '<div class="legend-item"><span class="dot-store"></span> 店家（黑點）</div>' +
    '<div class="legend-item"><span class="line-sample"></span> 規劃路線（機車路線，沿平面道路行駛，避開高速公路與快速道路；道路服務不可用時改為直線示意）</div>';
  const stopsHtml = res.routes.map((r) => `<h4>路線 ${esc(r.route_no)}</h4><ol>` +
    r.stops.map((s) => `<li>#${s.seq} ${esc(s.order_no)}：${esc(s.store.name)} → ${esc(s.recipient.name)}（本段 ${s.leg_distance_km} km）</li>`).join('') + '</ol>').join('');
  $('plan_stops').innerHTML = stopsHtml;
}
function renderPlan(res) {
  renderPlanInfo(res);
  if (!layer) return;
  layer.clearLayers();
  // P2-9: every route is drawn in the same red, exactly as the legend says
  // (red numbers = recipients in stop order, black dots = stores, red line =
  // the route). Per-route colours used to contradict the legend.
  const ROUTE_COLOR = '#d62728';
  const all = [];
  res.routes.forEach((r) => {
    const pts = [];
    r.stops.forEach((s) => {
      pts.push([s.store.lat, s.store.lng], [s.recipient.lat, s.recipient.lng]);
      L.marker([s.recipient.lat, s.recipient.lng], { icon: L.divIcon({ className: '', html: `<div style="background:${ROUTE_COLOR};color:#fff;border-radius:50%;width:24px;height:24px;text-align:center;line-height:24px;font-weight:bold">${s.seq}</div>` }) })
        .bindPopup(`#${s.seq} ${esc(s.order_no)} 收件：${esc(s.recipient.name)}`).addTo(layer);
      L.circleMarker([s.store.lat, s.store.lng], { radius: 5, color: '#333' }).bindPopup(`店家 ${esc(s.store.name)}`).addTo(layer);
    });
    // Road-following geometry when OSRM succeeded; otherwise the straight
    // polyline through the stops (flagged 直線示意 in the info panel).
    const line = (r.geometry && r.geometry.length > 2) ? r.geometry : pts;
    L.polyline(line, { color: ROUTE_COLOR }).addTo(layer);
    all.push(...line);
  });
  if (all.length) { map.invalidateSize(); map.fitBounds(all, { padding: [30, 30] }); }
}
$('plan_info').onclick = safe(async (e) => {
  const c = e.target.dataset.confirm, x = e.target.dataset.cancel, g = e.target.dataset.gotoCarbon;
  if (g) { switchTab('carbon'); return; }
  if (c) {
    await api('POST', `/api/routes/${c}/confirm`, null, '確認派單（碳排估算已自動儲存）');
    if (LAST) { LAST.routes.forEach((r) => { if (String(r.route_id) === String(c)) r.status = 'confirmed'; }); renderPlanInfo(LAST); }
    document.querySelectorAll('.pick:checked').forEach((b) => { b.checked = false; });
    updatePickCount(); loadPlan();
  }
  if (x) {
    const j = await api('POST', `/api/routes/${x}/cancel`, null, '取消路線');
    if (LAST && j.route) { LAST.routes.forEach((r) => { if (String(r.route_id) === String(x)) r.status = j.route.status; }); renderPlanInfo(LAST); }
    loadPlan();
  }
});

// ---- carbon
const loadCarbon = safe(async () => {
  const allRoutes = (await api('GET', '/api/routes')).routes;
  const showCancelled = $('rt_show_cancelled').checked;
  const routes = (showCancelled ? allRoutes : allRoutes.filter((r) => r.status !== 'cancelled')).slice(0, 20);
  $('rt_note').textContent = showCancelled
    ? `共 ${allRoutes.length} 條路線，顯示全部（最新 20 條在前）。`
    : `共 ${allRoutes.length} 條路線，已取消的 ${allRoutes.filter((r) => r.status === 'cancelled').length} 條預設隱藏，僅顯示最新 20 條。`;
  DRIVERS = (await api('GET', '/api/drivers')).drivers;
  const dname = Object.fromEntries(DRIVERS.map((d) => [d.id, d.name]));
  const es = (await api('GET', '/api/carbon/estimates')).estimates;
  const estimated = new Set(es.map((x) => x.route_id));
  table('rt', ['路線', '外送員', '訂單', '距離 km', '狀態', '操作'],
    routes.map((r) => {
      let op = '';
      if (r.status === 'cancelled') op = '<span class="hint">已取消</span>';
      else if (r.status === 'draft') op = '<button disabled title="請先到路徑規劃確認路線">需先確認路線</button>';
      else if (estimated.has(r.id)) op = '<button disabled>已估算 ✓</button>';
      else op = `<button data-est="${r.id}" class="primary">估算碳排</button>`;
      return `<tr><td>${esc(r.route_no)}</td><td>${esc(dname[r.driver_id] || '')}</td><td>${r.stop_order.length}</td><td>${r.total_distance_km}</td><td>${pill(r.status)}</td><td>${op}</td></tr>`;
    }));
  table('et', ['路線', '油耗', '基準', '排放', '減碳', '減碳率', '操作'],
    es.map((x) => `<tr><td>${esc(x.route_no)}</td><td>${x.fuel_used_l} L</td><td>${x.baseline_emission_kg} kg</td><td>${x.estimated_emission_kg} kg</td><td>${x.reduction_kg} kg</td>
      <td>${(x.reduction_rate * 100).toFixed(1)} %</td><td><button data-del="${x.id}">刪除(軟刪除)</button></td></tr>`));
});
$('rt_show_cancelled').onchange = () => loadCarbon();
$('carbon').onclick = safe(async (e) => {
  if (e.target.dataset.est) { await api('POST', '/api/carbon/estimate', { route_id: Number(e.target.dataset.est) }, '碳排估算'); loadCarbon(); loadDash(); }
  if (e.target.dataset.del) { await api('DELETE', `/api/carbon/estimates/${e.target.dataset.del}`, null, '刪除估算'); loadCarbon(); loadDash(); }
});

// ---- ESG
let ESG_REPORTS = [];
let ESG_DETAIL = null;
const esgRate = (r) => (r.baseline_emission_kg > 0 ? (r.total_reduction_kg / r.baseline_emission_kg * 100).toFixed(1) + '%' : '—');
function downloadEsgSummary(r) {
  const lines = [
    '智慧低碳外送路徑規劃與碳排放動態估算系統 — ESG 減碳成效模擬報告摘要',
    `報告編號：${r.report_no}`,
    `產生時間（台灣時間）：${fmtTW(r.created_at)}`,
    `累計模擬訂單：${r.total_orders} 筆`,
    `總距離：${r.total_distance_km} km`,
    `總排放：${r.total_emission_kg} kgCO2e`,
    `基準排放：${r.baseline_emission_kg ?? 0} kgCO2e`,
    `總減碳：${r.total_reduction_kg} kgCO2e`,
    `減碳率：${esgRate(r)}（減碳量 ÷ 基準排放）`,
    `節省距離：${r.saved_distance_km} km`,
    `節省燃油量：${r.total_fuel_saved_l ?? 0} L（節省距離 ÷ 52 km/L）`,
    `統計期間：${r.period_start ? fmtTW(r.period_start) : '—'} ～ ${r.period_end ? fmtTW(r.period_end) : '—'}（最早與最晚一筆估算的產生時間）`,
    '說明：數字為全部已估算路線的加總（不限統計期間）；減碳量＝基準排放 − 實際排放。本系統所有訂單皆為模擬資料。',
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${r.report_no}.txt`;
  a.click();
  URL.revokeObjectURL(a.href);
}
const loadEsg = safe(async () => {
  const d = await api('GET', '/api/carbon/dashboard');
  $('esg_n').textContent = d.total_orders; $('esg_p').value = Math.min(500, d.total_orders);
  $('esg_gen').disabled = ME.role !== 'admin';
  ESG_REPORTS = (await api('GET', '/api/esg/reports')).reports;
  const shown = ESG_REPORTS.slice(0, 20);
  table('gt', ['報告編號', '訂單數', '總距離', '總排放', '總減碳', '節省距離', '產生時間', '操作'],
    shown.map((r) => `<tr><td>${esc(r.report_no)}</td><td>${r.total_orders}</td><td>${r.total_distance_km} km</td><td>${r.total_emission_kg} kg</td><td>${r.total_reduction_kg} kg</td><td>${r.saved_distance_km} km</td><td>${fmtTW(r.created_at)}</td>
      <td><button data-view="${r.id}">詳情</button> <button data-del="${r.id}">刪除(軟刪除)</button></td></tr>`));
  $('esg_note').textContent = ESG_REPORTS.length > 20 ? `僅顯示最新 20 筆，共 ${ESG_REPORTS.length} 筆報告。` : `共 ${ESG_REPORTS.length} 筆報告。`;
  const latest = ESG_REPORTS[0];
  $('esg_hint').textContent = (latest && latest.total_orders === d.total_orders && latest.total_emission_kg === d.total_emission_kg && latest.total_reduction_kg === d.total_reduction_kg)
    ? `自最新報告（${latest.report_no}）後沒有新的估算資料，再產生會和它完全相同。`
    : '';
});
$('esg_gen').onclick = safe(async () => {
  const d = await api('GET', '/api/carbon/dashboard');
  const latest = ESG_REPORTS[0];
  // No misleading confirm-then-409: with no new estimate data, say so once,
  // clearly, and create nothing. The backend 409 remains as the guard.
  if (latest && latest.total_orders === d.total_orders && latest.total_emission_kg === d.total_emission_kg && latest.total_reduction_kg === d.total_reduction_kg) {
    show(`自上一份報告（${latest.report_no}）後沒有新的估算資料，內容會完全相同，未重複產生。請先確認新路線（估算會自動儲存）再產生報告。`, false);
    return;
  }
  await api('POST', '/api/esg/generate', null, '產生 ESG 報告'); loadEsg();
});
$('esg').onclick = safe(async (e) => {
  if (e.target.id === 'esg_dl' && ESG_DETAIL) { downloadEsgSummary(ESG_DETAIL); return; }
  if (e.target.dataset.view) {
    const r = (await api('GET', `/api/esg/reports/${e.target.dataset.view}`, null, '讀取報告')).report;
    $('gd').innerHTML = `<div class="report-card"><h3>ESG 報告 ${esc(r.report_no)}</h3><dl>
      <dt>產生時間</dt><dd>${fmtTW(r.created_at)}</dd>
      <dt>累計模擬訂單</dt><dd>${r.total_orders} 筆</dd>
      <dt>總距離</dt><dd>${r.total_distance_km} km</dd>
      <dt>總排放</dt><dd>${r.total_emission_kg} kgCO₂e</dd>
      <dt>基準排放</dt><dd>${r.baseline_emission_kg ?? 0} kgCO₂e</dd>
      <dt>總減碳</dt><dd>${r.total_reduction_kg} kgCO₂e</dd>
      <dt>減碳率</dt><dd>${esgRate(r)}</dd>
      <dt>節省距離</dt><dd>${r.saved_distance_km} km</dd>
      <dt>節省燃油量</dt><dd>${r.total_fuel_saved_l ?? 0} L</dd>
      <dt>統計期間</dt><dd>${r.period_start ? fmtTW(r.period_start) : '—'} ～ ${r.period_end ? fmtTW(r.period_end) : '—'}</dd>
      </dl><p class="hint">數字為全部已估算路線的加總（不限統計期間）；統計期間為最早與最晚一筆估算的產生時間；減碳量＝基準排放 − 實際排放。</p>
      <button id="esg_dl">下載摘要 (.txt)</button></div>`;
    ESG_DETAIL = r;
  }
  if (e.target.dataset.del) { await api('DELETE', `/api/esg/reports/${e.target.dataset.del}`, null, '刪除報告'); loadEsg(); }
});

// ---- factors
const FACTOR_ROLES = [
  { key: '碳排係數', role: '用途：計算「排放」。排放 ＝ 里程 × 0.078 kgCO₂e/km。數字越大，同一段路算出的排放越多。' },
  { key: '油耗', role: '用途：計算「油耗」。油耗 ＝ 里程 ÷ 52 km/L。數字越大，同一段路算出的用油越少。' },
];
let FACTORS = [];
const loadFactors = safe(async () => {
  const isAdmin = ME && ME.role === 'admin';
  $('ff').style.display = isAdmin ? '' : 'none';
  $('factor_hint').textContent = isAdmin
    ? '係數決定估算結果。管理員可新增或更新係數；修改係數只影響之後新產生的估算，已經產生的估算不會改變。係數不提供刪除（碳排領域不實體刪除，保留稽核軌跡）。'
    : '係數決定估算結果。本頁為唯讀檢視：新增或更新係數需要管理員權限，請以 admin 登入。修改係數只影響之後新產生的估算，已經產生的估算不會改變。';
  FACTORS = (await api('GET', '/api/factors')).factors;
  const fs = FACTORS;
  table('ft', ['ID', '名稱', '數值', '單位', '來源', '生效日', '啟用', ...(isAdmin ? ['操作'] : [])],
    fs.map((f) => `<tr><td>${f.id}</td><td>${esc(f.name)}</td><td>${f.factor_value}</td><td>${esc(f.unit)}</td><td>${esc(f.source)}</td><td>${f.effective_date}</td><td>${f.is_active ? '是' : '否'}</td>${isAdmin ? `<td><button data-fedit="${f.id}">編輯</button></td>` : ''}</tr>`));
  $('factor_roles').innerHTML = fs.map((f) => {
    const role = FACTOR_ROLES.find((x) => f.name.includes(x.key));
    return `<div class="factor-role"><b>${esc(f.name)}（${f.factor_value} ${esc(f.unit)}）</b><br>${role ? role.role : ''}<br><span class="hint">來源：${esc(f.source)}，生效日 ${f.effective_date}。</span></div>`;
  }).join('');
});

(async () => {
  try {
    ME = (await api('GET', '/api/auth/me')).user;
    $('who').textContent = `${ME.username}（${ME.role === 'admin' ? '管理員' : '一般使用者'}）`;
    loadDash();
  } catch (_) { location.href = '/'; }
})();
