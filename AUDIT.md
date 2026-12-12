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


---

# 第二部分 — 全專案對照審查（2026-12-11，依使用者要求擴大範圍）

對照兩份原始文件逐項核對：
- 期中設計 PDF `workspace/user/files/_______1_yrwd.pdf`（9 類別、4 套件、4 條依賴、方法與規則）
- 期末驗收 PDF `workspace/user/files/__SA_________2_zsux.pdf`（2027-01-06 12:00、文件 50%＋影片 50%）
- 驗證方式：程式碼 grep＋ live 站 curl＋手算。圖表（Use Case／Activity／Class／Sequence／CRUD／Package 圖）皆為 PDF 內嵌圖片，文字抽取僅得標題，圖內細節無法驗證——以下只認列文字可驗證的部分，圖內細節列為「無法驗證」。

## 一、期中設計對照：類別、方法、規則

### 類別清單（9 核心＋2 額外）——全部通過
| 類別 | 位置 | 驗證 |
|---|---|---|
| RouteOptimizer（控制） | `src/services/RouteOptimizer.js` | ✓ 存在，唯一控制類別 |
| CarbonCalculator（控制） | `src/services/CarbonCalculator.js` | ✓ 存在，唯一控制類別 |
| SimulatedOrder | `src/models/SimulatedOrder.js` | ✓ |
| DeliveryDriver | `src/models/DeliveryDriver.js` | ✓ |
| RoadNetworkMatrix | `src/models/RoadNetworkMatrix.js` | ✓（haversine＋快取；OSRM 道路距離亦寫入同一快取，見 B12） |
| DeliveryRoute | `src/models/DeliveryRoute.js` | ✓ |
| CarbonFactor | `src/models/CarbonFactor.js` | ✓（環境部係數＋生效日） |
| CarbonEstimate | `src/models/CarbonEstimate.js` | ✓（油耗、基準、減碳比率；與 DeliveryRoute 1—1，`route_id UNIQUE`） |
| ESGReport | `src/models/ESGReport.js` | ✓（累計減碳總量、節省里程） |
| User（額外） | `src/models/User.js` | 設計外新增：登入與角色所需，已於 README 說明，非偏離 |
| DispatchUI（額外） | `public/` | 設計外新增：前端邊界類別，已於 README 說明，非偏離 |
| osrm.js（工具模組，非類別） | `src/services/osrm.js` | 新增：OSRM 呼叫封裝，非期中類別，不計入 9 類別；不改 package 劃分 |

### 方法清單——除兩項已修正外全部通過
| 方法（期中） | 實作位置 | 驗證 |
|---|---|---|
| `validateOrderBatch()` | RouteOptimizer | ✓ 至少 5 筆＋座標完整，錯誤訊息含「至少 5 筆訂單」 |
| `validateCoordinates()`（Sequence 步驟 3–4） | RouteOptimizer | **C2 已修正**：原先無此具名方法，座標檢核寫在 `validateOrderBatch` 內；現已抽出為獨立方法並由 `validateOrderBatch` 呼叫 |
| `calculateOptimalRoutes()` | RouteOptimizer | ✓ 最近鄰居法＋OSRM 道路距離（見 A1） |
| `applyFallbackClustering()` | RouteOptimizer | ✓ ＞5 秒或 ＞12 筆時每組最多 3 筆；`force_fallback` 可示範 |
| `getDistance()`（Sequence 步驟 8–9） | RouteOptimizer | ✓ haversine＋`road_network_matrix` 快取 |
| `estimateRouteEmission(route, factor)` | CarbonCalculator | ✓ 簽章與期中一致（`route: DeliveryRoute, factor: CarbonFactor`）；僅已確認路線可估算（新增守門，見 A8） |
| `generateESGReport()` | CarbonCalculator | ✓ 累計 ≥500 筆才產生；防重複（見 A3） |

### 規則與閾值——全部通過（數字以程式碼常數驗證）
| 規則 | 期中 | 實作 | 驗證 |
|---|---|---|---|
| 最少訂單 | 至少 5 筆 | `MIN_ORDERS = 5` | ✓ smoke test：4 筆回 400 |
| 備援觸發 | 運算逾 5 秒或複雜度過高 | `FALLBACK_MS = 5000`，`FALLBACK_MAX_ORDERS = 12` | ✓ smoke test：force_fallback 拆成每組 ≤3 |
| 備援分群上限 | 單次併單上限 3 單 | `GROUP_SIZE = 3` | ✓ 同上 |
| ESG 門檻 | 累計 500 筆 | `ESG_THRESHOLD = 500` | ✓ smoke test：未滿回 400；live 500／500 |
| 碳領域不開放物理刪除 | carbon.domain 遵循稽核留存 | estimates／reports 為 `deleted_at` 軟刪除；係數為 `is_active=0` 停用 | ✓ 見下方軟刪除矩陣 |
| 兩控制類別解耦 | routing.optimization 與 carbon.analytics 無直接依賴 | RouteOptimizer 與 CarbonCalculator 互不 import；前端先取路線再呼叫估算 | ✓ grep：services 間無互相引用 |

### 套件依賴（4 條單向）——全部通過（以 require 驗證）
| # | 依賴 | 驗證 |
|---|---|---|
| 1 | routing.optimization ..> dispatch.domain | RouteOptimizer require SimulatedOrder、RoadNetworkMatrix、DeliveryRoute（＋db）✓ |
| 2 | carbon.analytics ..> carbon.domain | CarbonCalculator require CarbonFactor、CarbonEstimate、ESGReport ✓ |
| 3 | carbon.analytics ..> dispatch.domain | CarbonCalculator require DeliveryRoute、SimulatedOrder（baseline 與門檻檢核）✓ |
| 4 | carbon.domain ..> dispatch.domain | CarbonEstimate 以 `route_id` FK 參照 DeliveryRoute（1—1，`route_id UNIQUE`）✓；models 不 import services，反向依賴為零 ✓ |
| — | 無環（DAG） | 依賴方向皆為 Application→Domain 或 Domain 內部單向；無循環 ✓ |

### 本次對照新發現的偏離（C1–C5，皆已修正）
- **C1（P1，已修正）：「取消轉為草稿」實作與期中設計不符。**期中 PDF 第三節 DeliveryRoute 職責寫明「執行派單確認或取消轉為草稿之狀態操作」，Sequence 亦提及「轉草稿」；舊實作是已確認路線取消後變「已取消」，永不回草稿。已改為：已確認取消 → 退回草稿（其 assigned 訂單改回 pending）；草稿取消 → 已取消。前端按鈕改為「取消確認（退回草稿）」／「取消路線」；README、SPEC、smoke test（新增 3 項檢查：退回草稿、訂單回 pending、重新確認）同步更新。
- **C2（P2，已修正）：缺少具名方法 `validateCoordinates()`**（見上表）。
- **C3（P1，已修正）：ESGReport「支援匯出摘要報表」未實作。**期中 PDF 第三節 carbon.domain 職責包含「支援匯出摘要報表」，舊系統只有列表＋JSON 詳情，無任何匯出。已在詳情卡片加「下載摘要 (.txt)」按鈕（報告編號、台灣時間、總單數、總里程、總排放、總減碳、節省距離、統計期間）。
- **C4（文件，已修正）：TEST_LOG.md §5 過時。**寫著「瀏覽器點測尚未測試、部署不在範圍」，實際兩者皆已於 2026-12-11 完成；已更新為補記事實，並註明第 7 節修正尚未重新部署、部署後需再點測。
- **C5（文件，註記）：SPEC.md §0「Do NOT push / Do NOT create the remote repo」已過時。**該指示是給 agy 建置當時的；repo 已於 2026-12-11 經使用者同意建立並推送（學校帳號 413631622-tku）。SPEC 保留為建置規格原文，此處註記即可，不改原文。
- **已確認為「文件化澄清、非偏離」**：基準公式（期中未定義，採往返比較基準，已於 README／CarbonCalculator 註解說明）；額外 User／DispatchUI 類別（期末要求 UI＋登入所需）；OSRM 道路距離（期中只說「路網距離」，未規定直線或道路；改沿路走是使用者明確批准的修正，失敗退回直線並標示）。

## 二、期末驗收對照：檢查清單

| # | 驗收要求（期末 PDF） | 狀態 | 證據／備註 |
|---|---|---|---|
| 1 | 2027-01-06（三）12:00 前上傳 PDF 至 iClass，逾時不候、不補考 | 尚未開始 | 報告尚未撰寫；使用者須自行上傳（Ganganji 不代交） |
| 2 | 成績＝文件 50%＋影片 50% | 尚未開始 | 同上 |
| 3 | 系統須含 UI＋資料庫 | 通過 | UI：7 頁籤單頁應用（public/）；DB：SQLite 8 張表（src/db.js，與 SPEC §3 一致） |
| 4 | 文件須含 use case、ER-D、class diagram、sequence diagram、deployment diagram 等 | 尚未開始 | 屬報告文件工作；系統端已備齊對應實作（9 類別、ERD 可由 schema 產生） |
| 5 | 可用 vibe coding | 通過 | 本系統即以 vibe coding 實作（agy＋審查） |
| 6 | 報告目錄壹–陸（緒論／相關技術／概要設計／開發工具／實作及實驗結果／結論及未來發展） | 尚未開始 | 報告撰寫時依此目錄；概要設計需含 Use Case、Activity、Class、ERD、Deployment、狀態圖、甘特圖 |
| 7 | 報告第 1 頁：組員名單與詳細分工表＋貢獻度 | 尚未開始（待使用者） | 使用者已說：貢獻度先不寫、另有一位組員（姓名未說）、不要先分工。**需使用者提供第 4 位組員與分工才能寫** |
| 8 | 報告第 1 頁：操作展示影片 URL（YouTube 不公開或雲端硬碟可檢視） | 尚未開始 | 影片尚未錄製；須待部署確認後錄製 |
| 9 | 報告第 1 頁：GitHub 儲存庫 URL | 通過（待寫入報告） | https://github.com/413631622-tku/lowcarbon-delivery-system（公開） |
| 10 | 報告第 1 頁：系統測試入口 URL＋預設測試帳密（含管理員／一般使用者） | 通過（待寫入報告） | https://lowcarbon-delivery-system.onrender.com；admin／admin123、demo／demo123 |
| 11 | 報告檔名：`組別_專題名稱_期末報告.pdf`；內文必備：專題簡介與痛點、系統架構圖、ERD、核心功能、啟動與操作手冊（附截圖） | 尚未開始 | 報告撰寫時遵守；操作手冊截圖須取自部署後的公開站 |
| 12 | 影片最多 12 分鐘，須含完整核心功能操作＋口白或字幕，嚴禁僅 PPT 錄音，須清楚呈現系統實際運行畫面；內容含設計、實際運作、未來展望 | 尚未開始 | 須錄真實操作畫面；一鍵示範按鈕可讓錄影流程順暢 |
| 13 | 影片連結須「知道連結者皆可檢視」（將公告 iClass 供全班觀摩） | 尚未開始 | 上傳時確認權限 |
| 14 | GitHub：全部程式碼＋README 完整上傳；若 private 須加老師 cpyoue 為 Collaborator | 通過 | Repo 公開（故不需加 collaborator）；34 個追蹤檔案含 README、SPEC、AUDIT、TEST_LOG、render.yaml；無 .env、無密碼／API Key（見三、資安檢查） |
| 15 | 嚴禁上傳資料庫帳密、API Key、Token；.gitignore 排除 .env，提供 .env.example | 通過 | .gitignore 含 node_modules/、data/*.db、.env；.env.example 僅佔位值；追蹤檔案掃描無真實機密 |
| 16 | Type A：部署至雲端平台，提供公開 URL，評分期間（至成績公布）皆可連線；嚴禁 localhost | 通過（有風險，見備註） | Render 免費方案 Live（新加坡）；**風險**：免費方案久未使用會休眠，首次開啟需 30–60 秒喚醒；另 GitHub App 未連接，推送後不會自動重新部署，須手動重新部署。建議評分前確認服務為 Live 且重新部署為最新版 |
| 17 | 跨機零設定測試：未安裝開發環境的電腦／手機實際點開 URL，確認無權限／缺套件／閃退 | 尚未開始（部分） | 使用者手機／電腦已點開操作過；但「未安裝開發環境的乾淨裝置」正式測試尚未做——部署最新版後須補做（手機＋另一台電腦） |
| 18 | 期末當週不須到校，線上書面＋影片審查 | — | 流程要求，無系統工作 |

## 三、API 權限矩陣（live 驗證＋ smoke test）
| API | 未登入 | demo（一般） | admin |
|---|---|---|---|
| POST /api/auth/login | 200（帳密正確） | 200 | 200 |
| GET /api/orders、/drivers、/routes、/factors、/carbon/estimates、/carbon/dashboard、/esg/reports | 401 | 200 | 200 |
| POST /api/orders、/drivers、/routes/plan、/routes/:id/confirm、/cancel、/carbon/estimate | 401 | 200（符合設計：一般使用者可操作） | 200 |
| POST／PUT／DELETE /api/factors | 401 | **403**（live 驗證） | 200 |
| POST /api/esg/generate | 401 | **403**（live＋smoke 驗證） | 201／400／409 |
| DELETE /api/orders、/drivers | 401 | 200（受關聯守門限制，見 A8／B3） | 200 |
| 登入後 session id 重新產生（防 session fixation） | — | ✓（本次新增，auth.js `regenerate`） | ✓ |

## 四、計算手算驗證（live 資料，2026-12-11）
- RT-20261211-004：16.33 km × 0.078 ＝ 1.27374 kg ＝ 估算排放 ✓；基準（haversine 往返）40.455 km × 0.078 ＝ 3.155489 kg ＝ 基準排放 ✓；減碳 1.881749 kg ✓。
- RT-20261211-003：29.09 × 0.078 ＝ 2.26902 ✓；基準 68.666 km → 5.355933 ✓。
- RT-20261211-005：29.151 × 0.078 ＝ 2.273778 ✓；基準 71.083 km → 5.544472 ✓。
- ESG saved distance：基準總和 180.204 km − 里程總和 74.571 km ＝ 105.633 km，live ESG 報告為 105.632763 km（四捨五入一致）✓。
- 本機 OSRM 驗證（第 7 節）：道路 26.498 km vs 同順序直線 15.910 km；幾何折線長 26.509 km ≈ 回傳總距離 ✓；排放 26.498 × 0.078 ＝ 2.066844 ✓；油耗 26.498 ÷ 52 ＝ 0.509577 ✓；道路基準 57.14 km → 4.456842 ✓；減碳 53.6% ✓。
- 注意：live 現有 3 筆估算為 OSRM 修正「前」產生，基準為 haversine；重新部署後新產生的估算將使用道路基準，數字會與舊的不同——屬預期行為，報告中須說明口徑（見 README）。

## 五、種子資料真實性（live 500 筆驗證）
- 店家緯度 25.030046–25.099956、經度 121.500099–121.579873，全部落在台北市中心陸地範圍內；收件人亦全部在框內。
- 店家→收件人直線距離：平均 1.173 km，最大 2.178 km，僅 7／500 筆超過 2 km（框邊夾取所致，仍屬合理外送距離）。
- 狀態分布：delivered 395、assigned 55、pending 50——待處理 50 筆足夠示範（一次示範用 5 筆）。
- 殘留限制：店名／收件人皆為「模擬店家 N／模擬收件人 N」流水名稱，無真實地址文字；地圖上只能看到座標與路名，報告中須說明為模擬資料。

## 六、軟刪除矩陣（程式碼＋ smoke test）
| 資料 | DELETE 行為 | 驗證 |
|---|---|---|
| carbon_estimates | 設 `deleted_at`，列表排除 | ✓ smoke：刪除後列表為空 |
| esg_reports | 設 `deleted_at`，列表排除 | ✓ 程式碼；smoke 未覆蓋（手動：live 510 筆皆未刪除） |
| carbon_factors | `is_active=0`（無 deleted_at 欄位） | ✓ 程式碼＋README 註明 |
| simulated_orders | 實體刪除，但有估算或被未取消路線引用時回 400 | ✓ smoke（兩種情況皆 400） |
| delivery_drivers | 實體刪除，但有估算關聯時回 400；否則將其路線 driver_id 設 NULL | ✓ 程式碼；smoke 未覆蓋刪除路徑 |
| delivery_routes | 無 DELETE API；僅狀態流轉（draft／confirmed／cancelled）＋超時重算時刪除草稿列 | ✓ 程式碼 |

## 七、本次對照新增修正（C1–C3，見上文）與測試
- C1 取消轉為草稿、C2 validateCoordinates、C3 ESG 匯出摘要、登入 session regenerate。
- `npm test`：**26／26 PASS**（原 23 項＋新增 3 項：退回草稿、訂單回 pending、重新確認）。
- 實機端對端（本機乾淨種子庫）：規劃 → 確認 → 取消（→草稿、訂單回 pending）→ 草稿估算 400 → 重新確認 → 估算 200（排放 2.066844 kg，與第 7 節相同路線數字一致）。
- 前端靜態對照重跑：`public/app.js` 使用的 id（含新增的 `esg_dl`）皆存在於 HTML；`ESG_DETAIL` 變數用於下載摘要。
- 測試後本機資料庫已重建為乾淨種子狀態（500／5／2／2，0 路線／估算／報告）。

## 八、殘留 P2（本次不修）
- P2-1 分頁不改變網址、瀏覽器上一頁無法回到某分頁（hash 路由，架構改動）。
- P2-2 係數頁無編輯 UI（API 支援管理員修改；係數為評分固定參數，維持唯讀較安全）。
- P2-3 ESG 報告無 PDF 匯出（僅 .txt 摘要下載；正式 PDF 屬報告文件工作）。
- P2-4 外送員無編輯 UI（僅新增／刪除）。
- P2-5 `POST /api/routes/plan` 接受任何非取消訂單（含已送達者）；期中 `validateOrderBatch` 只規定筆數與座標，故不另加狀態守門，UI 僅列出待處理訂單。
- P2-6 備援觸發（＞5 秒）以 async OSRM 計時：OSRM 慢時可能誤觸發分群，隨後各組仍以 OSRM 規劃；屬可接受的保守行為。
- P2-7 `express-session` 預設 MemoryStore（單一進程示範系統；Render 免費方案僅一個執行個體，可接受）。
- P2-8 OSRM 公開示範伺服器無 SLA；失敗退回直線並標示（見第一部分 P2-7）。
- P2-9 Live 站現有 510 份重複 ESG 報告與 5 條測試路線為測試資料；下次 Render 重新部署時以乾淨種子重建。

---

# 第三部分：第二輪修正（2026-12-11，P0-1～P2-9）

對照程式碼＋公開站真實 API 再次檢查後發現的新問題。公開站當時狀態：儀表板總距離 306.359 km、總排放 8.391786 kg（306.359 × 0.078 = 23.90 ≠ 8.39）；15 條路線（草稿 8、已確認 7），距離多為 15.571／22.013 km 重複值；待處理訂單由種子 50 筆降至 25 筆。

## P0-1. 儀表板數字加不起來——已修

- 位置：`CarbonCalculator.dashboard()`。
- 原因：總距離統計「所有未取消路線」，總排放／總減碳只統計「已有估算的路線」，路線數統計「所有未取消路線」——三組數字口徑不同，live 上 306.359 km 對 8.392 kg 肉眼可見不符。
- 修正：四個數字改為同一組——「已有碳排估算且未取消的路線」：總距離、總排放、總減碳皆為該組加總，路線數為該組筆數。`total_orders` 維持全庫非取消訂單數（與路線集合無關，另行標示）。儀表板提示文字同步改為此口徑，並寫明「總排放 ＝ 總距離 × 0.078」。
- 驗證：本機端對端 31.944 km → 排放 2.491632 kg，31.944 × 0.078 = 2.491632 精確一致；smoke 新增「dashboard totals add up」檢查。

## P0-2. 待處理訂單會用完——已修

- 位置：種子待處理僅 50 筆（delivered 395、assigned 55）；確認路線每批消耗 5 筆，live 已降至 25 筆，再跑 5 次示範就無法規劃。
- 修正：新增管理員專用 `POST /api/orders/reset-pending`（`target` 預設 50，可設 5–500；demo 回 403），訂單管理頁加「重置待處理訂單（管理員）」按鈕。設計（`SimulatedOrder.resetPending`）只做兩件安全的事：(A) 把「不在任何已確認路線」的已指派訂單放回待處理；(B) 不足時把最早的已送達模擬訂單改回待處理，但跳過任何在未取消路線中或已有估算的訂單。兩步都以 `target` 為上限——第一版曾無上限翻回全部 55 筆種子 assigned，待處理衝到 100 筆，已修正為恰好補到目標值。訂單總數不變（仍 500 筆），ESG 500 筆門檻不受影響；不刪除任何估算或報告。一鍵示範待處理不足時，錯誤訊息直接提示管理員去訂單管理按重置。
- 驗證：本機乾淨種子庫規劃＋確認 5 筆後（pending 45、assigned 60），重置後恰為 pending 50、assigned 55、delivered 395，總數 500；demo 呼叫回 403；smoke 新增 3 項檢查。

## P0-3. 相同訂單可重複規劃，草稿堆積——已修

- 位置：`POST /api/routes/plan`、`DeliveryRoute.findDuplicate`。
- 原因：同一批訂單可無限次規劃，live 上 15 條路線中有多條相同距離（15.571／22.013 km）的草稿；碳排頁也無篩選，越堆越長。
- 修正：規劃前比對訂單集合（順序無關）：已有草稿或已確認路線含完全相同訂單組合時，後端回 409（錯誤訊息註明既有路線編號與狀態），前端顯示該訊息；備援分群時每組同樣檢查。已取消路線不擋（可重新規劃）。碳排頁預設隱藏已取消路線（勾選框可顯示），路線列表僅顯示最新 20 條並註明總數。已確認路線及其估算一律不刪除。
- 驗證：本機同一批 5 筆第二次規劃回 409；smoke 新增「planning the same order set twice is refused (409)」。

## P1-4. 路線幾何每次重算——已修

- 位置：`GET /api/routes/:id` 每次呼叫 `RouteOptimizer.routeGeometry()`（再問一次 OSRM），幾何可能改變或退回直線。
- 修正：`delivery_routes` 新增 `geometry`（TEXT，JSON）、`road_following`（INTEGER）、`driver_leg_km`（REAL）三欄（`db.js` 冪等遷移，舊庫自動補欄；Render 以乾淨種子重建亦適用）。`Route.create` 在規劃當下寫入 OSRM 幾何與旗標；`GET /:id` 只回傳儲存值，絕不再呼叫 OSRM。舊列（geometry 為 NULL）退回經過停靠點的直線折線並標 `road_following: false`。列表 `GET /api/routes` 剝除幾何欄位，避免 payload 膨脹。
- 驗證：本機規劃回傳幾何 984 點，`GET /api/routes/1` 回傳幾何與規劃時逐點相等（`JSON.stringify` 比對），`road_following: true`；smoke 新增兩項檢查。

## P1-5. ESG 統計期間與總數對不上——已修（採「明說加總範圍」）

- 位置：`CarbonCalculator.generateESGReport()`、ESG 詳情卡片、`.txt` 摘要。
- 原因：總數為「全部已估算路線的加總」，但 `period_end` 寫的是產生當下時間，暗示總數只算該期間內。
- 修正：總數口徑不變（全部已估算路線加總），但三處同步明說——UI 提示、詳情卡片、`.txt` 摘要皆寫「數字為全部已估算路線的加總（不限統計期間）；統計期間為最早與最晚一筆估算的產生時間」。`period_end` 改為最晚一筆估算的產生時間（不再是產生報告的當下）。README／本節記錄此選擇。
- 驗證：本機 ESG-20261211-001：單一估算，`period_start == period_end == 2026-12-11T08:07:39.865Z`（該筆估算時間），總數與該筆估算一致。

## P1-6. ESG 詳情沒有減碳率——已修

- 位置：`esg_reports` 新增 `baseline_emission_kg` 欄（冪等遷移，舊報告預設 0，卡片顯示「—」）；`generateESGReport` 將各筆估算的基準排放加總寫入；詳情卡片與 `.txt` 摘要皆顯示「減碳率 ＝ 總減碳 ÷ 基準排放」。
- 驗證：本機 ESG-20261211-001：基準 4.349046 kg、總減碳 1.857414 kg，減碳率 42.7%；節省里程 23.813 km ＝ 55.757 − 31.944（基準里程由基準排放 ÷ 0.078 還原），一致。

## P1-7. 外送員位置未被使用——已修（採「計入路程＋基準同起點」）

- 位置：`RouteOptimizer.calculateOptimalRoutes`、`CarbonCalculator.baselineOrigin`。
- 原因：外送員 `current_lat/lng` 只存不用，路線從第一家店開始算。
- 修正：有指派外送員且有位置時，路線從外送員位置出發（OSRM  waypoints 首點為外送員位置；最近鄰居排序的起點亦為該點），第一停靠段含「外送員 → 第一家店」，該段里程以 `driver_leg_km` 寫入路線並顯示於規劃資訊（「含外送員前往第一家店 X km」）；無外送員或無位置時維持從第一家店開始。基準起點改為與實際路線同一出發點（有位置的外送員位置，否則第一家店），使減碳比較口徑一致；此定義已寫入 README 與本節。未改基準公式本身（仍為每單各自往返）。
- 驗證：本機同一批 5 筆（外送員 A，位置 25.066, 121.543）：`driver_leg_km = 1.258`，總距離 31.944 km（含該段），幾何 984 點、`road_following: true`；smoke 新增「driver leg is included」檢查（遠處外送員，`driver_leg_km > 5`）。

## P2-8. 登入頁角色說明——已修

- 登入頁原有一行角色說明不完整，改為：「admin（管理員）：可操作全部功能，包含產生 ESG 報告與修改碳排係數；demo（一般使用者）：可規劃路線與估算碳排，但不能產生 ESG 報告、也不能修改碳排係數。」

## P2-9. 地圖圖例與實際顏色不符——已修

- 原：備援多組路線用藍／綠／紫等色畫線、標記，圖例卻只寫紅色。修正：全部路線統一用紅色 `#d62728` 畫線與標記，與圖例（紅色數字＝收件人、黑點＝店家、紅線＝路線）一致；各組以停靠清單（路線編號）區分。

## 本輪刻意未修

- `POST /api/routes/plan` 仍接受任何非取消訂單（含已送達者）；期中 `validateOrderBatch` 只規定筆數與座標，UI 僅列出待處理訂單（沿用第二部分 P2-5 的決定）。
- 幾何不做壓縮／簡化：855–984 點約 15 KB／路線，SQLite TEXT 可接受；Leaflet 直接渲染無效能問題。
- 重置待處理不補種子：不改種子筆數分布（delivered 395／assigned 55／pending 50），以免 ESG 門檻或測試假設改變。
- OSRM 仍為公開示範伺服器，無 SLA；5 秒逾時＋直線退回＋「直線示意」標示維持不變。

---

# 第四部分：山地／公園種子點（2026-12-11，使用者回報）

- 發現：使用者截圖顯示黑點（店家）孤立在北安路／福西營區上方的大片綠地（圓山／劍潭山／忠烈祠一帶），紅色 OSRM 路線沿山下道路走、到不了該標記，並問「每次遇到山地就都不會跑到（有辦法直接把山地的資料刪除嗎？）」。
- 原因：種子改為台北市中心單一矩形（緯度 25.03–25.10，經度 121.50–121.58）後雖不再落海，但該矩形仍涵蓋圓山／劍潭山綠地、基隆河河濱公園與東／北側山地。公開站核對：500 筆訂單中有 **80 筆**店家或收件人落在粗略圓山框（緯度 25.075–25.095，經度 121.515–121.55）內；山地／公園內無外送道路，OSRM 只能吸附到山下道路，故畫面上的路線到不了點。
- 修正：種子（`src/seed.js`）改為三個面積相近的平地市區街廓——中山／大同（25.045–25.068，121.512–121.535）、松山／忠孝（25.040–25.058，121.540–121.570）、大安／信義（25.035–25.050，121.530–121.565）；收件人夾限在自家店家的同一街廓內，外送員位置亦同。選點沿用既有種子 RNG 且每筆仍為相同抽取次數，狀態分布不變（delivered 395／assigned 55／pending 50），種子時不連網。前端「填入隨機座標」與訂單／外送員表單提示同步改為同一三街廓；README／SPEC 種子範圍同步更新。山地點是刪除而非隱藏：下次 Render 重新部署以新種子重建資料庫後，公開站即無山地點（本次未部署）。
- 驗證（暫存資料庫全新種子）：500 筆中圓山框內 **0 筆**；店家緯度 25.035130–25.067981、經度 121.512275–121.569952，收件人緯度 25.035–25.068、經度 121.512–121.570；店家與收件人落在三街廓外者皆 0 筆、與店家不同街廓者 0 筆；5 位外送員位置皆在街廓內。本機伺服器規劃 5 筆待處理訂單（494、490、482、479、471，外送員 A）：`road_following: true`，總距離 16.444 km（`driver_leg_km = 1.513`），幾何 581 點；逐點量測 10 個店家／收件人點到 OSRM 折線的最短距離，最大值 **78.9 m**（其餘 3.4–36.9 m），皆在 300 m 內——路線確實到得了每一站。`npm test` 見下（新增回歸測試後 **37/37 PASS**；無測試寫死舊座標框）。

- 附帶修正（使用者回報，同一輪）：**碳排估算軟刪除後不能再估算**。原因：`CarbonEstimate.getByRoute()` 無 `deleted_at` 過濾，`estimateRouteEmission()` 找到已軟刪除列便原樣回傳，而列表查詢有過濾 `deleted_at IS NULL`，故畫面永遠看不到；且 `carbon_estimates.route_id` 為 UNIQUE，重新 INSERT 亦會失敗。修正採「復活同一列」：再估算時重新計算全部欄位，清除 `deleted_at` 並更新 `created_at`（`CarbonEstimate.resurrect`），不實體刪除，符合碳排領域不實體刪除的稽核保留原則。同型檢查：ESG 報告軟刪除不阻擋重新產生——最新報告查詢與估算彙總皆過濾 `deleted_at IS NULL`，報告編號以全部列（含已刪除）計數不重用；其餘 `carbon_estimates` 存在性查詢（訂單／外送員刪除守門）刻意保留稽核語意，未改。驗證（全新種子庫）：路線 16.444 km，首次估算排放 1.282632 kg（16.444 × 0.078）、油耗 0.316231 L（16.444 ÷ 52）；軟刪除後列表為空，再估算回同一 id=1、`deleted_at: null`、數值相同且重新出現在列表；ESG 產生 201（ESG-20261211-001）→ 重複產生 409 → 軟刪除後列表為空 → 重新產生 201（ESG-20261211-002）。smoke 新增 2 項回歸檢查，`npm test` **37/37 PASS**。

---

# 第五部分：機車路線不得走高速公路／快速道路（2026-12-11，使用者回報）

- 發現：使用者指出「是機車，所以不能上高速、快速」。核對屬實：原 `src/services/osrm.js` 使用 OSRM 公開示範伺服器的汽車 profile（`https://router.project-osrm.org/route/v1/driving`），本機種子同一批 5 筆待處理訂單的汽車路線為 23.794 km，路段包含**建國快速道路**——機車依法不能行駛，路線與里程皆不成立。
- 替代方案查證：(1) OSRM 示範伺服器 `exclude=motorway` 回 HTTP 400，該伺服器不支援排除；(2) 其 `/bike` profile 回傳與汽車完全相同的 23.794 km 路線（含建國快速道路），並非真正的自行車 profile；(3) Valhalla 公開伺服器（`valhalla1.openstreetmap.de`，motorcycle costing）逾時約 45 秒，不可靠，不採用。
- 修正：改用 FOSSGIS OSRM 伺服器的自行車 profile `https://routing.openstreetmap.de/routed-bike/route/v1/driving`（免 API key），作為**機車路線近似**：避開高速公路與快速道路，走平面道路與巷弄。路線規劃與碳排基準共用 `src/services/osrm.js` 同一端點（基準逐筆往返亦同），兩邊口徑一致、可比較；全專案僅此一處組 OSRM URL，無 table service 使用。請求附 User-Agent 標示專案；5 秒逾時、失敗退回 haversine 直線並標示「直線示意」、60 秒冷卻、規劃當下儲存幾何、外送員首段計入等既有行為不變。畫面與文件同步明說：路徑規劃提示、路線徽章與圖例、碳排頁提示、頁尾、`algorithm` 回應文字（「OSRM 機車路線（避開高速公路與快速道路，走平面道路）」）、README、SPEC 皆已更新。
- 誠實限制：這**不是**真正的機車 profile。自行車 profile 可能走巷弄、自行車可通行的捷徑（機車未必會走或能走），也可能避開部分機車可走的主要平面道路；里程因此為近似值。報告中應如此說明，不得宣稱為合法機車路徑規劃。
- 驗證（暫存資料庫全新種子，本機伺服器）：5 筆待處理訂單（494、490、482、479、471，外送員 A）規劃 → `RT-20261211-001`，總距離 **13.442 km**（`driver_leg_km = 0.843`），`road_following: true`，幾何 444 點；以相同 waypoints 直接查詢端點的 73 個路段路名（南京東路、光復北路／南路、市民大道四／五段平面、八德路、敦化北路、松江路及各巷弄），含「高速／快速／高架」者 **0 個**。確認後估算：排放 1.048476 kg ＝ 13.442 × 0.078 精確一致，油耗 0.2585 L，基準排放 1.402362 kg（基準里程約 17.979 km，同一端點計算），減碳 0.353886 kg、減碳率 25.2%，為正值且口徑一致。`npm test` **37/37 PASS**（無測試寫死舊端點或舊演算法字串，未修改測試）。

---

# 第六部分：外部檢查報告之高優先缺口（2026-12-12，使用者轉交檢查結果）

使用者請他人以瀏覽器實測公開站並對照期中文件，提出缺口清單。以下逐項記錄核對結果（屬實／部分屬實／不成立）、修正與證據。本輪使用者核准先做「應該補的」第一批；碳排圖表／優化前後對照圖為第二批（使用者先前暫停），本輪未做；外送員通知頁未做。

## 屬實，已修

### 1. UC-04 未自動估算（流程順序倒置）
- 核對：屬實。原規劃只產生草稿，須確認後再到碳排頁手動按估算；期中 Activity／Sequence 步驟 13–20 為規劃後自動 `estimateRouteEmission()`、同時呈現路徑與碳排分析，再由調度者確認派單或取消轉草稿。
- 修正：`CarbonCalculator.previewRouteEmission()` 與持久估算共用同一計算（同一係數、同一基準、同一路由端點）；`POST /api/routes/plan` 對每條路線（含備援分群各組）回傳 `carbon_preview`，路徑規劃頁在確認前即顯示排放、基準排放與基準距離、減碳量、減碳率、油耗。預覽**只計算不寫入**，草稿不污染儀表板／ESG。`POST /api/routes/:id/confirm` 確認後自動儲存估算並回傳 `estimate`，碳排頁直接顯示「已估算 ✓」；手動按鈕保留給軟刪除後重新估算。兩服務仍互不引用，由 routes handler（DispatchUI 側）把路線交給 CarbonCalculator，符合期中解耦設計。
- 連帶一致性：儀表板、最近估算列表、ESG 彙總改為只計「已確認」路線的估算；取消已確認路線退回草稿後，估算列保留稽核但不計入、不顯示，重新確認後恢復。儀表板同一批路線口徑不變（排放＝距離×0.078）。
- 驗證：全新種子庫規劃 5 筆（494、490、482、479、471，外送員 A）→ 13.442 km，預覽排放 1.048476 kg＝13.442×0.078、油耗 0.2585 L、基準距離 17.979 km、基準排放 1.402362 kg、減碳 0.353886 kg、減碳率 25.235%；草稿期間儀表板全為 0、估算列表為空。確認後估算自動儲存且數值與預覽相同，儀表板 13.442 km／1.048476 kg／0.353886 kg。

### 2. UC-02 碳排係數頁唯讀（CRUD 缺 C、U）
- 核對：屬實（後端 POST／PUT 管理員 API 原已存在，畫面無表單且標示唯讀）。
- 修正：係數頁新增管理員專用新增／編輯表單（名稱、數值、單位、來源、生效日、啟用），列表管理員可見「編輯」；一般使用者（demo）唯讀並顯示需管理員權限的說明。**無刪除按鈕**（UC-02 為 C、R、U；碳排領域不實體刪除）。修改只影響之後的新估算（原行為不變）。
- 驗證：smoke 新增管理員建立／更新成功、demo 建立／更新皆 403。

### 3. UC-01 外送員缺編輯（CRUD 缺 U）、派單後狀態未連動
- 核對：屬實（後端 PUT 原已存在，畫面只有刪除；確認路線不改外送員狀態）。
- 修正：外送員列表新增「編輯」，填入既有表單以 PUT 儲存（姓名／電話／車輛／位置／狀態）。狀態連動規則：確認派單 → 指派外送員變「忙碌」；取消已確認路線退回草稿 → 若該外送員無其他已確認路線則回到「可用」（離線者不自動改）；取消草稿不影響外送員狀態。規則已寫入 README 與外送員頁提示。
- 驗證：端到端外送員 A 確認後 busy；smoke 另驗取消退回草稿後 available、PUT 編輯成功。

### 4. ESG 報告缺 totalFuelSavedL
- 核對：屬實（期中 ESGReport 類別有此欄位，系統未呈現）。
- 修正：`esg_reports` 新增 `total_fuel_saved_l` 欄（冪等遷移）；計算＝節省距離 ÷ 油耗係數（52 km/L），即基準油耗−實際油耗。詳情卡片與下載 .txt 皆顯示「節省燃油量 (L)」。
- 驗證：ESG-20261212-001 節省距離 4.537 km，節省燃油量 0.08725 L＝4.537÷52 精確一致；smoke 以補齊 500 筆後產生報告手算核對。

### 5. 取消按鈕命名混淆
- 核對：部分屬實。行為原本正確（已確認取消→草稿、草稿取消→已取消），但兩者同名易誤會。
- 修正：草稿按鈕改「取消草稿」、已確認按鈕改「取消派單（轉草稿）」、確認按鈕改「確認派單」。行為不變。

## 重新評估後追加（同輪）

### 6. ESG 重複產生 UX——需修，已修
- 核對：檢查者半對。後端 409 原已擋下重複產生，但畫面先跳「仍要產生嗎？」確認框，暗示可以繼續，按下後才被 409 拒絕，訊息矛盾。
- 修正：移除該確認框；無新估算資料時按產生，直接顯示一則清楚中文訊息（自上一份報告後沒有新的估算資料、未重複產生、請先確認新路線）且不產生報告。後端 409 保留為最終守門（端到端實測重複產生回 409）。

### 7. RoadNetworkMatrix 無介面——需修（便宜版），已修
- 核對：屬實。矩陣類別存在於程式內部，畫面無檢視／同步介面。
- 修正：路徑規劃頁新增「產生／同步路網距離矩陣」：以勾選訂單的店家／收件人停靠點（上限 12 個停靠點＝6 筆訂單，超過回清楚訊息）呼叫 FOSSGIS OSRM table service（`routed-bike/table/v1/driving`，同一自行車 profile，5 秒逾時），以標籤矩陣表呈現兩兩平面道路距離（km）；失敗退回 haversine 直線距離並標示。涵蓋 UC-01 的產生／檢視／重新同步。誠實說明：矩陣即時向 OSRM 取得檢視，**不儲存於資料庫、非從外部資料庫同步**（README 已明說）；規劃時道路段距離另快取於 `road_network_matrix` 表。
- 驗證：端到端 5 筆訂單 → 10×10 矩陣，來源 `osrm`，對角線 0，第一筆店家→收件人 1.11 km；smoke 驗 10×10 與超過上限 400。

### 8. 儀表板「最近碳排估算」未即時更新——複查，未重現，不改邏輯
- 核對：程式碼切換分頁即重新載入（`switchTab → loadDash → GET /api/carbon/estimates`），端到端確認估算後估算列表 API 立即回傳該筆（RT-20261212-001，1.048476 kg），儀表板總數同步更新，未重現過期顯示。保險起見，碳排頁估算／刪除成功後另在背景刷新儀表板資料（`loadDash()`），屬無害補強。未做瀏覽器實測，證據為程式碼路徑＋API 實測。

### 9. 寬表格在 1280px 被裁切——需修 CSS，已修
- 核對：屬實。原表格 `white-space:nowrap`，長來源文字把操作欄推出畫面，須橫向捲動。
- 修正：表格字體 13px、內距縮小、文字欄可換行（長來源字串不再撐寬），操作欄（最後一欄）固定於右側，1280px 下按鈕不需捲動即可點；`.tscroll` 橫向捲動保留為後備；矩陣表例外（數字不換行、首欄固定）。手機版規則未動。驗證方式為檢視 CSS 規則（內容區寬 1200px 上限、操作欄 sticky right），未做瀏覽器截圖驗證。

### 10. 軟刪除按鈕 vs CRUD 備註「不開放刪除」——不改，文件說明
- 決定：不隱藏按鈕。使用者明確需要「刪除估算後可重新估算」；刪除為軟刪除（`deleted_at`），不實體刪除，保留稽核軌跡，與「不開放物理刪除」原則不衝突。README 新增「軟刪除與稽核保留」一節供報告引用。

## 本輪未做（第二批／刻意不做）
- 碳排視覺化圖表與優化前後對照圖：使用者先前暫停（「現不要改」），本輪未做。
- 外送員 Actor 通知介面：未做（第二批候選）。
- 路網矩陣儲存／外部資料庫同步：不做，採即時 OSRM 檢視並明說。

## Part 7 — app.js 初始化錯誤（2026-12-12 外部檢查者抓到，已修）

第一批修正部署後，外部檢查者實測發現 `app.js:44 Uncaught ReferenceError: safe$ is not defined` 與 `Cannot access loadDash before initialization`，登入後動態資料全空白。查證屬實：係數表單 handler 被誤植進 `loadDash` 定義中段，儀表板函式被截斷。後端 57 項測試全過也沒抓到，因為沒有前端執行測試。已還原 `loadDash`、將係數 handler 移回係數區段，並新增 `tests/frontend.js`（stub DOM 執行 app.js，初始化 ReferenceError/TDZ 即失敗，且驗證儀表板卡片有渲染；已確認舊版會被此測試擋下）。`npm test` 現含前端測試。
