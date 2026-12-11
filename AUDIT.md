# AUDIT — 全面檢查報告（2026-12-11）

檢查人：Ganganji（子代理，全面審查＋修正）。範圍：全部原始碼
（`src/services`、`src/routes`、`src/models`、`public/`、`src/seed.js`、`src/db.js`、
`src/app.js`）＋ `SPEC.md`、`README.md`，並以 curl 對照公開站
`https://lowcarbon-delivery-system.onrender.com`（admin 登入）的實際資料驗證。

> 關於先前那份瀏覽器點測報告：其中多處細節是錯的，已逐項核對。
> 證實為誤報：外送員不是「陳小明／王小華…」，實際是「模擬外送員 A–E」
> （live `GET /api/drivers`）；登入頁沒有 driver1／user1 按鈕，只有
> admin／demo（`public/login.html`）；碳排係數來源是環境部，不是 IPCC
> （`src/models/CarbonFactor.js` 與 live `GET /api/factors`）；「多出一條
> RT-20261211-005」不是別人建立的，是使用者自己稍早規劃的 9 筆路線
> （live `GET /api/routes`：RT-005，9 筆，29.151 km，confirmed）。
> 以下只收錄「程式碼＋live 資料雙重驗證」的問題，標註驗證方式。

嚴重度：P0＝會讓老師卡住或誤判（評分直接受影響）；P1＝會困惑、誤讀，
但流程仍可完成；P2＝建議改進，本次先不動。

## 驗證過的 live 現況（2026-12-11 15:39 UTC 前後）

- 訂單 500 筆：pending 50、assigned 55、delivered 395、cancelled 0。
- 路線 5 條：RT-001 draft 16.33 km（5 筆）、RT-002 confirmed 23.93 km
  （6 筆，**沒有估算**）、RT-003 confirmed 29.09 km（7 筆，已估算）、
  RT-004 confirmed 16.33 km（5 筆，已估算）、RT-005 confirmed 29.151 km
  （9 筆，已估算）。
- 估算 3 筆；儀表板總距離 74.571 km＝29.09＋16.33＋29.151（只有已估算路線）。
- ESG 報告 **510 筆**，除 001（29.09 km）外，002–510 數字完全相同
  （74.571 km、5.816538 kg），產生時間集中在 2026-12-11 07:32–07:35 UTC，
  約 3 分鐘內被連續產生 500 多份。

---

## P0

### A1. 路線用直線畫，穿過建築物（「用飛的」）——已修
- 位置：`src/services/RouteOptimizer.js` `getDistance`／`calculateOptimalRoutes`
  用 haversine 直線距離；`public/app.js` `renderPlan` 用 `L.polyline(pts)` 把
  店家／收件點直線連起來。
- 使用者看到：地圖上的紅線斜切過大樓、馬路，29.151 km 也是直線加總，
  不是真的騎車里程。
- 驗證：程式碼＋使用者截圖（民生東路一帶，紅線切過街區）＋ live RT-005。
- 修正：見 AUDIT 末尾「本次修正」第 1 項（OSRM 沿道路）。

### A2. 確認路線後畫面仍顯示 draft——已修
- 位置：`public/app.js` `$('plan_info').onclick`：confirm／cancel 成功後只顯示
  頂端綠色橫幅，沒有重新渲染 `plan_info`，也沒有重新載入路線狀態；
  勾選框與確認／取消按鈕原地保留。
- 使用者看到：「確認路線：成功」但下方仍寫「狀態 draft」，必須切換分頁才
  知道其實已變成 confirmed。
- 驗證：程式碼（`plan_info` onclick 內無任何 re-render）。

### A3. ESG 報告可無限重複產生，live 已有 510 份完全相同的報告——已修
- 位置：`src/services/CarbonCalculator.js` `generateESGReport()`：只要
  ≥500 筆就每次 INSERT 一份新報告，不檢查「自上一份報告後有無新資料」；
  `public/app.js` `loadEsg` 沒有任何事前提示。
- 使用者看到：報告列表 510 筆，002–510 數字一模一樣，無法區分；列表
  載入全部 510 筆，手機上根本滑不完。
- 驗證：live `GET /api/esg/reports` 回傳 510 筆（見上方現況）。
- 修正：後端在無新估算資料時回 409 拒絕重複產生；前端產生前先比對，
  相同內容時先警告、需確認才送出；列表只顯示最新 20 筆。

### A4. ESG 詳情印出原始 JSON——已修
- 位置：`public/app.js` `$('esg').onclick`：`$('gd').textContent =
  JSON.stringify(report, null, 2)`；`public/index.html` 的 `#gd` 是 `<pre>`。
- 使用者看到：`"total_distance_km": 74.571`、`"period_start":
  "2026-12-11T07:28:43.621Z"` 等原始欄位與 UTC 時間，老師看不懂。
- 驗證：程式碼＋使用者截圖（ESG-20261211-002 的 JSON 印在頁面下方）。
- 修正：詳情改為中文卡片（欄位＋單位＋台灣時間），列表加「產生時間」欄。

### A5. 儀表板「總距離」只算有估算的路線，但字面上像全部路線——已修
- 位置：`src/services/CarbonCalculator.js` `dashboard()`：`total_distance_km`
  是 `SUM(r.total_distance_km)` 且 `JOIN carbon_estimates`，即只有「已有
  估算的路線」才計入；`total_routes` 卻是全部未取消路線。
- 使用者看到：live 儀表板總距離 74.571 km，但 5 條路線加總是 98.501 km
  （RT-002 的 23.93 km 沒算進去），且頁面完全沒說明統計範圍。
- 驗證：live 數字 29.09＋16.33＋29.151＝74.571，與 dashboard 回傳一致。
- 修正：`dashboard()` 的總距離改為「所有未取消路線」加總；排放／減碳
  仍只統計已估算路線；儀表板加一句話寫明各自的統計範圍；README 同步說明。

### A6. 訂單一次載入 500 筆，無搜尋、篩選、分頁——已修
- 位置：`public/app.js` `loadOrders` 直接渲染全部 500 筆；
  `public/index.html` 訂單區沒有搜尋框、篩選器或分頁控制。
- 使用者看到：要找 5 筆待處理訂單只能一直往下捲、肉眼逐筆看。
- 驗證：程式碼＋ live 訂單狀態分布（pending 僅 50／500）。
- 修正：單號／店家／收件人關鍵字搜尋、狀態篩選、每頁 20 筆分頁。

### A7. 確認路線不會把訂單改為「已指派」，同一批訂單可重複規劃——已修
- 位置：`src/services/RouteOptimizer.js` `confirmRoute`／`cancelRoute`
  只改路線狀態，不動訂單狀態；`src/routes/routes.js` `/plan` 接受任何
  非取消訂單。
- 使用者看到：live RT-001（draft）和 RT-004（confirmed）是同一批 5 筆
  訂單（同為 16.33 km）；規劃頁的待處理清單裡，已確認路線的訂單還在，
  可以再被勾選、再規劃一次。
- 驗證：live RT-001／RT-004 距離與筆數相同；程式碼無訂單狀態更新。
- 修正：確認路線時把該批 pending 訂單改為 assigned；取消已確認路線時
  把 assigned 訂單改回 pending（僅限仍為 assigned 者）。

### A8. 草稿路線也可以估算碳排——已修
- 位置：`src/services/CarbonCalculator.js` `estimateByRouteId` 只擋
  cancelled，不擋 draft；`public/app.js` 碳排頁每條非取消路線都有
  「估算碳排」按鈕。
- 使用者看到：還沒確認的路線也能算出碳排，流程上不合理；且估算已存在
  時再按一次只回同一筆、數值不變，只顯示「成功」，無法判斷是已估算
  還是剛估算。
- 驗證：程式碼；live RT-001 為 draft 且尚無估算（尚未被誤估，但可被估）。
- 修正：後端只允許 confirmed 路線估算（draft 回 400）；前端 draft 顯示
  「需先確認路線」（停用），已有估算顯示「已估算 ✓」（停用）。

---

## P1

### B1. 最近鄰居法的「最近」與成本算法不一致——已修
- 位置：`src/services/RouteOptimizer.js` `calculateOptimalRoutes`：
  選下一個訂單時比的是 `cur → 收件人` 的直線距離，但實際計入總距離
  的是 `cur → 店家 ＋ 店家 → 收件人`。收件人很近、店家很遠的訂單會被
  優先選走，路線反而變長。
- 驗證：程式碼（`getDistance(cur, recipient)` 用於排序，`d1 + d2` 用於計價）。
- 修正：排序改用每筆訂單的整段成本 `cur→店家＋店家→收件人`（仍用
  haversine 做排序，OSRM 只對排好的順序取一次道路距離，見第 1 項）。

### B2. 基準（baseline）用直線算，但排放用道路里程算，單位口徑不一致——已修
- 位置：`src/services/CarbonCalculator.js` `baselineKm` 固定用 haversine；
  修正後 `total_distance_km` 是 OSRM 道路里程（通常為直線的 1.2–1.4 倍）。
- 影響：減碳量會被系統性低估（基準偏小）；短路線有可能出現不合理的
  低減碳率。
- 驗證：程式碼；live RT-004 直線 16.33 km，道路里程預期約 19–21 km。
- 修正：基準改用 OSRM 逐筆往返（起點→店家→收件人→起點，一筆訂單一次
  OSRM 呼叫，多筆並行）；任一筆失敗時該筆退回 haversine；基準各段
  道路距離寫入 `road_network_matrix` 快取，供 ESG 彙總重用。

### B3. 刪除訂單只擋「已有估算」，不擋「已被路線引用」——已修
- 位置：`src/routes/orders.js` DELETE 只檢查 `Order.hasEstimate`；
  `src/models/SimulatedOrder.js` `hasEstimate` 只看估算。
- 影響：刪掉一筆已被路線引用的訂單後，該路線的 `stop_order` 會指向
  不存在的訂單；`GET /routes/:id` 會默默少一個停靠點，基準計算也跳過
  它，數字悄悄變錯。
- 驗證：程式碼（`Order.remove` 無外鍵保護；`routes.js` `/:id` 用
  `.filter(Boolean)` 靜默丟棄）。
- 修正：訂單被任何未取消路線引用時，DELETE 回 400。

### B4. 地圖沒有圖例、沒有停靠順序清單——已修
- 位置：`public/app.js` `renderPlan`：只畫紅色數字圓圈（收件人）與
  黑色圓點（店家），無圖例、無對照表。
- 使用者看到：不知道 1–5 號是哪筆訂單、黑點是什麼。
- 驗證：程式碼＋使用者截圖。
- 修正：圖例（紅數字＝收件人依停靠順序、黑點＝店家、線色＝路線）＋
  停靠順序清單（#1 SIM-xxxxx 店家 → 收件人）＋道路／直線示意標示。

### B5. 關鍵名詞全站無定義——已修
- 位置：`public/index.html` 各頁皆無說明文字。
- 缺：基準是什麼、油耗怎麼算、強制備援是什麼意思、ESG 的 500／500
  是什麼門檻、儀表板數字算哪些路線。
- 驗證：程式碼（index.html 各 section 僅標題＋表格）。
- 修正：碳排頁加公式說明（排放＝里程 × 0.078；油耗＝里程 ÷ 52；
  基準＝每筆訂單各自往返一趟的總和）；強制備援旁加一行解釋；
  ESG 頁加門檻說明；儀表板加統計範圍說明；係數頁加每筆係數的角色說明。

### B6. 外送員狀態顯示英文 raw 值，碳排表外送員只顯示數字 ID——已修
- 位置：`public/app.js` `loadDrivers` 直接印 `d.status`
  （available／busy／offline）；`loadCarbon` 直接印 `r.driver_id`；
  `loadPlan` 下拉選單印 `(${d.status})`。
- 驗證：程式碼＋ live drivers（status 皆為 available／busy）。
- 修正：狀態對照為中文（可用／忙碌／離線）；碳排表顯示外送員姓名；
  規劃下拉選單標示忙碌者（忙碌仍可選，但標明）。

### B7. 訂單／外送員新增表單只有 placeholder，沒有欄位標籤；訂單表單的
### 「狀態」下拉選單極易被誤認為篩選器——已修
- 位置：`public/index.html` `#of`、`#df` 的 input 只有 placeholder；
  訂單新增表單的 `<select id="o_st">` 放在表格正上方。
- 驗證：程式碼（瀏覽器報告此點屬實）。
- 修正：新增表單加 `<label>`；訂單區改為上方「篩選列」（搜尋＋狀態篩選
  ＋分頁），下方「新增訂單」區塊，兩者分開標題。

### B8. 手機上表格溢出、數字黏在一起——已修
- 位置：`public/style.css` 無 `white-space:nowrap`、無手機斷點；
  `public/index.html` 儀表板「最近碳排估算」、外送員、碳排、ESG、係數
  表格都沒有 `.scroll` 包裹（只有訂單與規劃表有）。
- 使用者看到：手機上路線編號斷行、按鈕文字被壓直、欄位擠壓。
- 驗證：程式碼（僅 `#ot`、`#pt` 有 `.scroll`）；瀏覽器報告的
  「3.08691357.6%」即為欄位擠壓所致。
- 修正：全部表格包 `.scroll`（橫向捲動）、`td/th` 不換行、手機斷點
  （地圖高度、按鈕最小高度、導覽字體）。

### B9. 成功回饋只有一行綠色橫幅，沒有下一步引導——已修
- 位置：`public/app.js` `show()`／各操作成功後僅顯示「XXX：成功」。
- 驗證：程式碼。
- 修正：確認路線後顯示「下一步：去估算碳排」按鈕；一鍵示範顯示
  步驟進度與結果摘要。

### B10. 沒有「一鍵示範」與「隨機選 5 筆」——已修
- 位置：`public/app.js` 規劃流程需手動勾 5 筆、切換分頁估算。
- 修正：儀表板加「一鍵示範」按鈕（隨機選 5 筆待處理 → 規劃 → 確認 →
  估算，步驟 1–2–3–4 指示）；規劃頁加「隨機選 5 筆」＋「已選 N 筆」
  計數＋清除選取。

### B11. 係數頁只有 2 筆唯讀資料，看不出係數是做什麼的——已修
- 位置：`public/app.js` `loadFactors` 只渲染表格；無編輯 UI（API 雖
  支援 PUT／POST／DELETE，但前端沒有入口）。
- 修正：每筆係數加角色說明與算式；加註「修改只影響之後新產生的估算，
  已產生的估算不會改變」。不新增編輯表單（見 P2）。

### B12. `road_network_matrix` 快取以精確浮點數比對，且混用直線／道路距離
### 而未標示來源——已修
- 位置：`src/models/RoadNetworkMatrix.js` `find` 用 `from_lat=? AND ...`
  精確比對；`src/services/RouteOptimizer.js` `getDistance` 把 haversine
  結果寫入同一張表。
- 影響：OSRM 道路距離若也寫入同一張表，後續查詢無法分辨來源；但同一
  組座標的道路距離是穩定的，混用不會算錯。
- 驗證：程式碼。
- 修正：OSRM 段距離同樣寫入快取（同一組座標的道路距離固定，可重用）；
  排序仍用 haversine（快取命中率高、免重複呼叫 OSRM）；README 註明
  快取內容為「道路距離（OSRM）或直線距離（OSRM 失敗時）」。

---

## P2（本次不修，原因如下）

- **P2-1 分頁不改變網址、瀏覽器上一頁無法回到某分頁**：需改為 hash
  路由，屬架構改動，評分不要求，留待報告操作手冊以文字說明。
- **P2-2 登入頁未說明 admin／demo 權限差異**：已順手在登入頁加一行
  說明（小改動，見修正清單），不列為未修。
- **P2-3 係數頁無編輯 UI**：API 已支援管理員 PUT／POST／DELETE；
  係數是評分用的固定參數，誤改風險高於便利，維持唯讀檢視＋說明。
- **P2-4 ESG 報告無下載／匯出**：報告內容可由列表＋詳情卡片完整呈現；
  匯出 PDF 屬報告文件的工作，不在系統內做。
- **P2-5 外送員無編輯 UI**：只有新增／刪除；評分流程不需要改外送員資料。
- **P2-6 `esg_reports` 編號計數含軟刪除列**：刪除後編號會跳號（如
  刪除 003 後下一份仍為 004 往上），不影響正確性，僅為編號不連續。
- **P2-7 OSRM 為公開示範伺服器，無 SLA**：可能限流或暫時不可用；
  已做 5 秒逾時＋直線退回＋畫面標示「直線示意」，並於 README 說明。

---

## 本次修正（2026-12-11，AUDIT 之後執行）

1. **道路路線（OSRM）**：`src/services/osrm.js`（新增，工具模組，非期中
   類別）：`fetchRoadRoute(waypoints)` 呼叫
   `https://router.project-osrm.org/route/v1/driving/{lng},{lat};…?overview=full&geometries=geojson`，
   5 秒逾時，失敗／逾時／非 Ok 時拋錯由呼叫端退回直線。
   `RouteOptimizer.calculateOptimalRoutes` 改為 async：先以 haversine
   段成本排序（修正 B1），再以一次 OSRM 呼叫取整條路線的道路距離與
   GeoJSON 幾何；失敗時用 haversine 總距離＋直線幾何並標
   `road_following:false`。`planRoutes`／`applyFallbackClustering`／
   `GET /routes/:id` 相應改為 async；`GET /routes/:id` 回傳 geometry。
   OSRM 呼叫失敗時 60 秒內不再重試（避免備援分群連續逾時）。
   Class／package 名稱與 DB schema 不變；`total_distance_km` 改為道路
   里程時，`algorithm` 欄位加註 `+ OSRM 道路距離`。
2. **基準改用道路距離**：`CarbonCalculator.baselineKmAsync(route)`：
   每筆訂單一次 OSRM 呼叫（起點→店家→收件人→起點），並行執行，
   失敗該筆退回 haversine；各段道路距離寫入 `road_network_matrix`。
   `estimateByRouteId`／`generateESGReport` 改為 async；`estimateRouteEmission`
   仍為每路線一筆、重複回傳既有列。公式不變（往返比較基準）。
3. **儀表板總距離口徑**：`dashboard()` 的 `total_distance_km` 改為所有
   未取消路線加總；UI 加註統計範圍。
4. **訂單狀態連動**：確認路線 → 該批 pending 訂單變 assigned；取消已
   確認路線 → assigned 訂單變回 pending。
5. **估算守門**：僅 confirmed 路線可估算；前端 draft 停用、已估算顯示
   「已估算 ✓」。
6. **ESG 防重複**：後端無新估算資料時回 409；前端產生前比對最新報告
   與目前儀表板數字，相同時需確認；列表只顯示最新 20 筆＋產生時間
   （台灣時間）；詳情改中文卡片。
7. **訂單刪除守門**：被任何未取消路線引用的訂單不可刪除（400）。
8. **前端 UI**：訂單搜尋／狀態篩選／20 筆分頁、表單加 label、篩選列與
   新增表單分區；全部表格 `.scroll`＋不換行＋手機斷點；地圖圖例＋停靠
   清單＋道路／直線標示；確認後即時刷新狀態＋「下一步：去估算碳排」；
   碳排頁公式說明＋外送員姓名；係數頁角色說明；外送員狀態中文、規劃
   下拉選單標示忙碌；一鍵示範（步驟 1–2–3–4）＋隨機選 5 筆＋已選計數；
   強制備援一行解釋；登入頁加角色說明一行。
9. **測試**：`tests/smoke.js` 增加「路線引用中的訂單不可刪除」檢查；
   其餘 20 項檢查不變（見 `TEST_LOG.md` 新增段落）。

## 殘留已知限制（寫入 README 與報告時需揭露）

- OSRM 為公開示範伺服器，無 SLA；失敗時退回直線並標示，不影響流程。
- 最近鄰居法為啟發式近似解，非最佳解；排序用 haversine、距離用 OSRM。
- Render 免費方案重啟後資料庫重置（啟動時重新種子），示範資料不保留。
- Live 站目前有 510 份重複 ESG 報告與 5 條測試路線，皆為測試資料；
  下次重新部署後資料庫會以乾淨種子重建（Render 啟動時 `npm run seed`）。
