# TEST_LOG — 測試紀錄

測試人：Ganganji（審查／測試）；實作：agy（Claude Sonnet 5.5 Medium，Vibe coding）
測試日期：2026-12-11。環境：Node v24.22.1，npm 10.9.4，本機 localhost:3000。
資料庫：SQLite（`data/app.db`，測試後已重建為乾淨種子狀態）。

## 1. 煙霧測試 `npm test`（`tests/smoke.js`，暫存資料庫）
執行：`npm test` — 結果：**20/20 PASS**（獨立重跑一次確認相同）。
- unauthenticated API returns 401 — PASS
- wrong password rejected (401) — PASS
- demo login works (role user) — PASS
- admin login works (role admin) — PASS
- GET /api/auth/me returns user — PASS
- create 6 orders — PASS
- invalid latitude rejected (400) — PASS
- <5 orders rejected with 至少 5 筆訂單 — PASS
- >=5 orders plan a route — PASS
- force_fallback splits into groups of <=3 — PASS
- confirm draft route — PASS
- carbon estimate works — PASS
- estimate is not duplicated — PASS
- dashboard totals — PASS
- order with carbon estimate cannot be deleted (400) — PASS
- estimate soft-deleted — PASS
- soft-deleted estimate hidden from list — PASS
- ESG generate forbidden for general user (403) — PASS
- ESG generate returns 400 before 500 orders — PASS
- factor create forbidden for general user (403) — PASS

## 2. 種子資料 `npm run seed`
執行：`rm data/app.db && npm run seed && npm run seed` — 結果：**PASS**。
- 第一次：inserted orders=500, drivers=5, factors=0（因素由 `db.js` 首次啟動時寫入）
- 第二次：inserted orders=0, drivers=0, factors=0（冪等，不重複）
- 最終總數：orders=500, drivers=5, factors=2, users=2, routes=0, estimates=0, reports=0
- 無 `.env` 檔案。

## 3. 實機 curl 驗證（`PORT=3000 node src/app.js`，種子資料庫）
| # | 測試 | 結果 |
|---|---|---|
| 1 | `GET /` | 200（未登入回傳登入頁） |
| 2 | 錯誤密碼登入 | 401 `{"ok":false,"error":"帳號或密碼錯誤"}` |
| 3 | `admin/admin123` 登入 | 200，role=admin |
| 4 | `GET /api/orders` | 500 筆 |
| 5 | `GET /api/drivers`、`GET /api/factors` | 5 位外送員；係數 0.078 kgCO2e/km、52 km/L |
| 6 | 3 筆訂單規劃路線 | 400 `路徑規劃至少 5 筆訂單（目前 3 筆）` |
| 7 | 6 筆訂單規劃路線（id 1–6） | 200，route RT-20261211-001，57.344 km（修正後），stop_order [3,4,6,5,1,2]，algorithm=nearest-neighbour TSP heuristic |
| 8 | `force_fallback: true`（6 筆） | 200，fallback=true，拆成每組 ≤3 筆 |
| 9 | 確認路線 `POST /api/routes/1/confirm` | 200，status=confirmed |
| 10 | 碳排估算 route 1 | 200，排放 4.472832 kg（= 57.344 × 0.078 ✓），油耗 1.102769 L（= 57.344 ÷ 52 ✓），基準 15.859677 kg，減碳 11.386845 kg（71.8%） |
| 11 | 重複估算同一路線 | 200，回傳同一筆 estimate（id=1，不重複建立） |
| 12 | `GET /api/carbon/dashboard` | 200，total_orders=500，total_emission_kg=14.48499（修正前數據） |
| 13 | `demo/demo123` 登入＋`POST /api/esg/generate` | 登入 200（role=user）；ESG 403 `需要管理員權限` |
| 14 | 管理員 `POST /api/esg/generate`（500 筆） | 201，report ESG-20261211-001，total_orders=500，total_reduction_kg=19.502264，saved_distance_km=250.029024（修正後數據） |
| 15 | 軟刪除估算 `DELETE /api/carbon/estimates/1` | 200，deleted_at 已設定；列表查詢不再顯示該筆 |
| 16 | 未登入 `GET /api/orders` | 401 `尚未登入` |
| 17 | 登入後 `GET /index.html` | 200，3544B，含 儀表板／訂單管理／外送員／路徑規劃／碳排估算／ESG 報告／碳排係數 7 個頁籤 |
| 18 | `GET /app.js`、`/style.css`、`/login.html` | 皆 200 |

另測兩批路線（修正後）：id 101–105，56.941 km，減碳 42.3%；id 201–207，53.666 km，減碳 53.7%。三批皆為正減碳。

## 4. 審查發現並修正的問題（2026-12-11）
1. **基準公式錯誤（已修正）**：原基準＝各訂單店家→收件人直線距離總和，合併路線永遠比基準長，第一次實測減碳量為 **−8.299 kg（−134.2%）**。修正為「每筆訂單各自從路線起點往返一趟（起點→店家→收件人→起點）」作為基準。期中文件未定義基準公式；修正處已註解於 `src/services/CarbonCalculator.js`，並同步更新 README 與 SPEC.md。
2. **種子座標不真實（已修正）**：原店家與收件人為全區獨立隨機點，直接距離約 15 km。修正為收件人落在自家店家約 2 公里內（`src/seed.js`）。
3. 修正後重新測試：`npm test` 20/20 PASS，實機三批減碳率 71.8%／42.3%／53.7%，ESG 報告正常產生。

## 5. 瀏覽器點測與部署（2026-12-11 補記）
- 前端在真實瀏覽器中的操作已由主代理以瀏覽器任務點測（2026-12-11，公開站）：7 個分頁流程皆可完成，但回報有多處細節錯誤（見 AUDIT.md：外送員姓名、登入按鈕、係數來源皆誤報），故每項問題皆以程式碼＋live API 重新驗證後才認列；點測發現的真問題（直線路線、ESG JSON 詳情、重複報告等）已於第 7 節修正。
- 公開 URL 部署（Render）已於 2026-12-11 完成：https://lowcarbon-delivery-system.onrender.com（免費方案，新加坡）。第 7 節修正尚未重新部署，部署後需再以真實瀏覽器點測一次（地圖沿街畫線、一鍵示範、ESG 詳情卡片、手機版）。

## 6. 測試後狀態
資料庫已重建為乾淨種子狀態：500 筆訂單、5 位外送員、2 筆係數、2 個示範帳號，0 條路線／估算／報告。

---

## 7. 全面審查＋修正（2026-12-11，AUDIT.md；OSRM 道路路線＋UI 改版）

測試人：Ganganji（子代理）。環境：Node v24，本機 localhost:3000，SQLite 乾淨種子庫。
審查依據：全部原始碼＋ live 站 `https://lowcarbon-delivery-system.onrender.com` curl 對照。
先前瀏覽器點測報告有多處誤報，已在 AUDIT.md 逐項更正（外送員實為「模擬外送員 A–E」、
登入僅 admin／demo、係數來源為環境部、RT-005 為使用者自己規劃的路線）。

### 7.1 煙霧測試 `npm test`（`tests/smoke.js`，暫存資料庫）
執行：`npm test` — 結果：**23/23 PASS**（原 20 項＋新增 3 項）。
- 新增：draft 路線不可估算（400）— PASS
- 新增：確認路線後其訂單變為 assigned — PASS
- 新增：被路線引用的訂單不可刪除（400）— PASS
- 其餘 20 項與第 1 節相同，全部 PASS（含 <5 筆拒絕、force_fallback 分群、
  估算不重複、ESG 未滿 500 筆回 400、一般使用者 ESG 403）。

### 7.2 實機端對端驗證（`PORT=3000 node src/app.js`，乾淨種子庫）
| # | 測試 | 結果 |
|---|---|---|
| 1 | admin 登入 | 200，role=admin |
| 2 | 5 筆待處理訂單規劃路線（id 494、490、482、479、471） | 200，`RT-20261211-001`，`road_following: true`，演算法 `nearest-neighbour TSP heuristic + OSRM 道路距離` |
| 3 | OSRM 道路幾何 | 855 個座標點；折線長度 26.509 km，與回傳總距離 26.498 km 一致（四捨五入）；最大相鄰點距 0.831 km、平均 0.031 km（密集沿街折線，非直線跳點） |
| 4 | 道路里程 vs 同順序直線里程 | 道路 26.498 km，直線 15.910 km，比值 1.67（台北市區單行道等因素；單段抽查 store1→store2：OSRM 2.969 km vs 直線約 2.6 km，比值 1.14） |
| 5 | 確認路線 | 200，status=confirmed；該批訂單狀態變為 assigned |
| 6 | 碳排估算 | 200，排放 2.066844 kg（= 26.498 × 0.078 ✓），油耗 0.509577 L（= 26.498 ÷ 52 ✓），基準 4.456842 kg（道路往返基準 57.14 km × 0.078），減碳 2.389998 kg（53.6%） |
| 7 | 重複估算同一路線 | 200，回傳同一筆 estimate（id=1，不重複建立） |
| 8 | 儀表板 | total_orders=500，total_routes=1，total_distance_km=26.498（改為所有未取消路線加總），total_emission_kg=2.066844，total_reduction_kg=2.389998 |
| 9 | ESG 產生 | 201，`ESG-20261211-001`，總減碳 2.389998 kg，節省距離 30.641 km（= 57.14 − 26.498 ✓） |
| 10 | ESG 重複產生 | **409** `自上一份報告（ESG-20261211-001）後沒有新的估算資料，內容完全相同，未重複產生` |
| 11 | `GET /api/routes/1` 詳情 | 200，含 geometry 855 點、`road_following: true` |
| 12 | 前端靜態對照 | `public/app.js` 使用的 53 個元素 id 在 `index.html`／`login.html` 中全部存在；新增 id（demo_btn、p_rand、plan_legend、plan_stops、o_q、esg_hint、factor_roles 等）皆存在 |

### 7.3 修正內容摘要（詳見 AUDIT.md）
- OSRM 道路路線（`src/services/osrm.js` 新增）：5 秒逾時，失敗退回直線並標示，60 秒冷卻避免連續逾時；基準改用道路往返距離。
- 最近鄰居排序改用整段成本（目前位置→店家→收件人）。
- 確認／取消路線連動訂單狀態（assigned／pending）；僅已確認路線可估算；被路線引用的訂單不可刪除；儀表板總距離口徑修正；ESG 防重複產生（409）。
- UI 改版（生態綠視覺識別、地圖為主角的路徑規劃頁、儀表板減碳數字主角、一鍵示範、訂單搜尋／篩選／分頁、地圖圖例＋停靠清單、ESG 中文詳情卡片、係數角色說明、狀態中文＋顏色一致、手機版表格橫向捲動）。

### 7.4 測試後狀態
本機測試伺服器已停止；資料庫已重建為乾淨種子狀態：500 筆訂單、5 位外送員、2 筆係數、2 個示範帳號，0 條路線／估算／報告／道路快取。
Live 站的測試資料（5 條路線、3 筆估算、510 份重複 ESG 報告）未更動，下次 Render 重新部署時會以乾淨種子重建。

### 7.5 尚未測試
- 改版後前端在真實瀏覽器中的點擊操作（subagent 無即時瀏覽器；僅靜態 id 對照＋API 驗證）。需在 Render 重新部署後以真實瀏覽器點測（地圖沿街畫線、一鍵示範、ESG 詳情卡片、手機版）。
- OSRM 公開示範伺服器無 SLA；本機測試時可用，失敗時系統退回直線並標示，不影響流程。

---

## 8. 全專案對照審查新增修正（2026-12-11，AUDIT.md 第二部分）

對照期中設計 PDF 與期末驗收 PDF 逐項核對後新增修正：
- C1 取消轉為草稿（期中設計原意）：已確認路線取消後退回草稿，訂單改回待處理；草稿取消後為已取消。
- C2 新增具名方法 `validateCoordinates()`（Sequence 步驟 3–4）。
- C3 ESG 詳情加「下載摘要 (.txt)」按鈕（期中設計「支援匯出摘要報表」）。
- 登入時重新產生 session id（防 session fixation）。
- 手算驗證 live 3 筆估算與 ESG 節省里程，全部與系統數字一致（見 AUDIT.md 第四節）。

測試：
- `npm test`：**26/26 PASS**（第 7 節 23 項＋新增 3 項：退回草稿、訂單回 pending、重新確認）。
- 實機端對端（本機乾淨種子庫）：規劃 → 確認 → 取消（→草稿、訂單回 pending）→ 草稿估算 400 → 重新確認 → 估算 200，排放 2.066844 kg。
- 測試後本機資料庫已重建為乾淨種子狀態（500／5／2／2，0 路線／估算／報告）。

---

## 9. 第二輪修正（2026-12-11，AUDIT.md 第三部分，P0-1～P2-9）

- `npm test`：**35/35 PASS**（第 8 節 26 項＋新增 9 項：儲存幾何與 GET 回傳一致、重複規劃 409、外送員里程計入、儀表板加總一致、重置待處理 demo 403／管理員成功／訂單回待處理）。
- 實機端對端（本機乾淨種子庫，500／5／2／2）：
  - 規劃 5 筆（外送員 A）：總距離 31.944 km、`road_following: true`、幾何 984 點、`driver_leg_km = 1.258`；同一批再規劃回 409；`GET /api/routes/1` 幾何與規劃時逐點相等。
  - 確認 → 估算：排放 2.491632 kg（31.944 × 0.078 精確一致）、油耗 0.614308 L（31.944 ÷ 52）、基準 4.349046 kg、減碳 1.857414 kg、減碳率 42.7%。
  - 儀表板：總距離 31.944 km、總排放 2.491632 kg、總減碳 1.857414 kg、路線數 1——四數同一集合，排放＝距離 × 0.078。
  - ESG 產生 201：ESG-20261211-001，基準 4.349046 kg、減碳率 42.7%、節省里程 23.813 km（基準里程 55.757 − 31.944），統計期間起訖皆為該筆估算時間 2026-12-11T08:07:39.865Z；第二次產生回 409。
  - 重置待處理：規劃＋確認後 pending 45／assigned 60，重置（target 50）後恰為 pending 50／assigned 55／delivered 395，總數仍 500；demo 呼叫回 403。附註：第一版重置無上限時曾把 55 筆種子 assigned 全數翻回，pending 衝到 100 筆，已修正為以 target 為上限（見 AUDIT.md 第三部分 P0-2）。
- 前端靜態對照：`public/app.js` 使用的 57 個 id 皆存在於 HTML（含新增 `o_reset_pending`、`o_reset_result`、`rt_show_cancelled`、`rt_note`）。
- 測試後本機資料庫已重建為乾淨種子狀態（500／5／2／2，0 路線／估算／報告），無測試伺服器在執行。
- 尚未測試：改版後前端在真實瀏覽器中的點擊操作（同第 7.5 節；需 Render 重新部署後點測）。

---

## 10. 山地／公園種子點修正（2026-12-11，AUDIT.md 第四部分）

- 全新種子（暫存資料庫 `DB_PATH=/tmp/mountain-check.db npm run seed`）：500 筆訂單（delivered 395／assigned 55／pending 50，分布不變）、5 位外送員、2 筆係數、2 個帳號。
- 圓山框（緯度 25.075–25.095，經度 121.515–121.55）內訂單：**0 / 500**（修正前公開站為 80 / 500）。
- 實際座標範圍：店家緯度 25.035130–25.067981、經度 121.512275–121.569952；收件人緯度 25.035–25.068、經度 121.512–121.570。三街廓（中山／大同、松山／忠孝、大安／信義）外店家 0 筆、收件人 0 筆；收件人與店家不同街廓 0 筆；5 位外送員位置皆在街廓內。
- 實機規劃（本機伺服器，暫存種子庫）：5 筆待處理訂單（id 494、490、482、479、471，外送員 A）→ `RT-20261211-001`，`road_following: true`，總距離 16.444 km，`driver_leg_km = 1.513`，幾何 581 點。逐點量測 10 個店家／收件人點到 OSRM 折線最短距離：3.4、4.5、5.0、6.0、12.3、13.1、14.4、16.5、36.9、78.9 m，最大值 78.9 m ≤ 300 m。
- 碳排估算軟刪除後再估算（使用者回報，同輪修正）：全新種子庫路線 16.444 km，首次估算排放 1.282632 kg（16.444 × 0.078）、油耗 0.316231 L（16.444 ÷ 52）、基準 1.855464 kg；軟刪除後列表為空，再估算復活同一列（id=1、`deleted_at: null`、重新計算數值）並重新出現在列表。ESG 軟刪除不阻擋重新產生：產生 ESG-20261211-001（201）→ 重複產生 409 → 軟刪除後列表為空 → 重新產生 ESG-20261211-002（201）。
- `npm test`：**37/37 PASS**（原 35 項＋新增 2 項回歸檢查：軟刪除後再估算復活、復活估算出現在列表；無測試寫死舊座標框）。
- 測試後本機 `data/app.db` 重建為乾淨種子狀態（500／5／2／2，0 路線／估算／報告），無測試伺服器在執行。公開站尚未重新部署，山地點待下次 Render 重新部署以新種子重建後刪除。

---

## 11. 機車路線避開高速公路／快速道路（2026-12-11，AUDIT.md 第五部分）

- 背景證據：原 OSRM 示範伺服器汽車 profile 同一批 5 筆訂單路線 23.794 km，路段含建國快速道路（機車不能行駛）；`exclude=motorway` 回 HTTP 400 不支援；其 `/bike` profile 回傳與汽車相同路線；Valhalla 公開伺服器 motorcycle costing 逾時約 45 秒。改用 FOSSGIS `https://routing.openstreetmap.de/routed-bike/route/v1/driving` 自行車 profile 作為機車路線近似（非真正機車 profile，限制見 AUDIT.md 第五部分）。
- 實機驗證（暫存資料庫全新種子 `DB_PATH=/tmp/moto-check.db`，本機伺服器 port 3107）：admin 登入 200；5 筆待處理訂單（494、490、482、479、471，外送員 A）規劃 200 → `RT-20261211-001`，總距離 13.442 km，`road_following: true`，幾何 444 點，`driver_leg_km = 0.843`，`algorithm` 為「nearest-neighbour TSP heuristic (最近鄰居法) + OSRM 機車路線（避開高速公路與快速道路，走平面道路）」。
- 路名檢查：以相同 waypoints（外送員＋各站店家／收件人）直接查詢新端點，距離 13.442 km、幾何 444 點與規劃結果一致；73 個路段路名為南京東路、光復北路／南路、市民大道四／五段（平面）、八德路、敦化北路、松江路、吉林路及各巷弄，含「高速／快速／高架」者 **0 個**。
- 基準同端點驗證：確認 200 後估算 200，排放 1.048476 kg ＝ 13.442 × 0.078 精確一致，油耗 0.2585 L（13.442 ÷ 52），基準排放 1.402362 kg（基準里程約 17.979 km），減碳 0.353886 kg、減碳率 25.2%，為正值。
- `npm test`：**37/37 PASS**（無測試寫死舊端點或舊演算法字串，未修改測試）。
- 測試後本機 `data/app.db` 重建為乾淨種子狀態（500／5／2／2，0 路線／估算／報告），無測試伺服器在執行。公開站尚未重新部署。

---

## 12. 外部檢查高優先缺口修正（2026-12-12，AUDIT.md 第六部分）

- `npm test`：**57/57 PASS**（原 37 項＋新增 20 項：規劃自動碳排預覽數值、草稿不污染儀表板／不寫入估算、備援各組皆有預覽、路網矩陣 10×10 與上限 400、確認自動儲存估算、取消退回草稿排除估算、外送員 busy→available 連動、外送員 PUT 編輯、ESG 節省燃油量手算、ESG 重複 409、係數管理員 C／U 與 demo 403）。
- 全新種子暫存庫端到端（`DB_PATH=/tmp/lcds-e2e/app.db`，本機伺服器 port 3987，admin 登入）：待處理 494、490、482、479、471＋外送員 A 規劃 → `RT-20261212-001`，13.442 km，`road_following: true`；自動預覽排放 1.048476 kg（13.442 × 0.078，差 0）、油耗 0.2585 L、基準距離 17.979 km、基準排放 1.402362 kg、減碳 0.353886 kg、減碳率 25.235%。草稿期間儀表板 total_routes／distance／emission／reduction 全為 0，估算列表為空。
- 路網矩陣：同批 5 筆 → 來源 `osrm`、10×10、對角線 0、首筆店家→收件人 1.11 km。
- 確認派單：估算自動儲存（id=1，數值與預覽相同），外送員 A 狀態 `available → busy`；儀表板 1 條路線、13.442 km、排放 1.048476 kg、減碳 0.353886 kg；最近估算來源 API 立即回傳該筆（儀表板未更新問題未重現，見 AUDIT 第六部分第 8 點）。
- ESG：產生 `ESG-20261212-001`（201），總距離 13.442 km、節省距離 4.537 km、節省燃油量 0.08725 L（4.537 ÷ 52 精確一致）；立即重複產生回 409。
- 測試後本機 `data/app.db` 重建為乾淨種子（500／5／2／2，0 路線／估算／報告，delivered 395／assigned 55／pending 50），測試伺服器已停止。公開站尚未重新部署。

## 2026-12-12 app.js 初始化錯誤修正

外部檢查者抓到 `safe$ is not defined` / `loadDash` TDZ，查證屬實（係數 handler 誤植進 loadDash）。還原 loadDash、handler 移回係數區段；新增 tests/frontend.js 並納入 npm test，舊版驗證會 FAIL、新版 PASS 且儀表板卡片渲染。
