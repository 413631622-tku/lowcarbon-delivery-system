# 智慧低碳外送路徑規劃與碳排放動態估算系統

淡江大學 系統分析期末專題 第 12 組。

> **重要：本系統所有訂單皆為模擬資料（SimulatedOrder），非真實外送訂單，與任何外送平台的真實資料無關。**

## 系統簡介
以最近鄰居法規劃多點合併外送路線，並依環境部公布之係數動態估算碳排放量、減碳量，累計達 500 筆模擬訂單後可產生 ESG 報告。

## 架構對應（4 個 package、9 個類別）
| Package | 位置 | 類別 |
|---|---|---|
| `dispatch.domain` | `src/models/` | SimulatedOrder, DeliveryDriver, RoadNetworkMatrix, DeliveryRoute |
| `carbon.domain` | `src/models/` | CarbonFactor, CarbonEstimate, ESGReport |
| `routing.optimization` | `src/services/RouteOptimizer.js` | RouteOptimizer（控制類別） |
| `carbon.analytics` | `src/services/CarbonCalculator.js` | CarbonCalculator（控制類別） |

另有兩個額外類別：`User`（`src/models/User.js`，帳號與角色）與 `DispatchUI`（`public/` 前端，為使用者介面邊界）。
RouteOptimizer 與 CarbonCalculator 互不引用；由前端（DispatchUI）取得路線後再呼叫碳排估算。

## 執行方式
```bash
npm install
npm run seed     # 建立 500 筆模擬訂單、5 位外送員、2 筆碳排係數、2 個示範帳號（可重複執行，不會重複建立）
npm start        # 開啟 http://localhost:3000
npm test         # 煙霧測試（使用暫存資料庫）
```
環境變數見 `.env.example`（`PORT`、`SESSION_SECRET`、`DB_PATH`）。資料庫為 SQLite（better-sqlite3），單檔 `data/app.db`（已加入 .gitignore）。地圖使用 Leaflet + OpenStreetMap（CDN，需要網路，無需 API key）。

## 測試帳號（僅供示範）
| 帳號 | 密碼 | 角色 |
|---|---|---|
| admin | admin123 | 管理員 |
| demo | demo123 | 一般使用者 |

密碼以 `crypto.scrypt` + 每位使用者獨立 salt 雜湊儲存。

## API 摘要（皆在 `/api` 下，除登入外需登入）
- `POST /auth/login`、`POST /auth/logout`、`GET /auth/me`
- `/orders`、`/drivers`：GET / POST / PUT / DELETE
- `/factors`：GET；POST / PUT / DELETE 僅管理員（DELETE 為 `is_active=0` 停用，因該表無 `deleted_at` 欄位）
- `POST /routes/plan {order_ids, driver_id, force_fallback?}`、`GET /routes`、`GET /routes/:id`、`POST /routes/:id/confirm`、`POST /routes/:id/cancel`
- `POST /carbon/estimate {route_id}`（僅已確認路線；草稿回 400）、`GET /carbon/estimates`、`DELETE /carbon/estimates/:id`（軟刪除）、`GET /carbon/dashboard`
- `POST /esg/generate`（僅管理員，未滿 500 筆回 400；無新估算資料時回 409 拒絕重複產生）、`GET /esg/reports`、`GET /esg/reports/:id`、`DELETE /esg/reports/:id`（軟刪除）
- `GET /routes/:id` 另回傳 `geometry`（道路或直線折線，[緯度, 經度] 陣列）與 `road_following`；`POST /routes/plan` 回傳的每條路線亦同。
- 錯誤格式：`{ok:false, error}`，狀態碼 400 / 401 / 403 / 404。

## 演算法與規則
- **最近鄰居 TSP 啟發式（nearest-neighbour TSP heuristic）**：自第一筆訂單的店家出發，每次走訪「整段成本最低」（目前位置→店家→收件人）的未走訪訂單。回應欄位 `algorithm` 會標示此演算法。結果為近似解，非最佳解。
- **道路距離（OSRM）**：排好順序後，以一次 OSRM 呼叫（公開示範伺服器 `router.project-osrm.org`，免 API key）取得沿道路行駛的距離與路線幾何，地圖上畫的是沿街道路線，不是直線。OSRM 逾時（5 秒）或不可用時，退回 haversine 直線距離並於回應標示 `road_following: false`、畫面標示「直線示意」。道路段距離快取於 `road_network_matrix`；排序本身仍用 haversine（快取命中率高、免重複呼叫）。
- 路徑規劃至少需 5 筆訂單且皆有座標。
- **備援分群**：路徑計算超過 5 秒，或訂單數 > 12（複雜度保護），或帶入 `force_fallback: true`，則每組最多 3 筆訂單分組各自規劃，回應 `fallback: true` 與 `reason`。
- **路線狀態**：草稿 → 確認（confirm）；已確認的路線取消後**退回草稿**（期中設計「取消轉為草稿」；草稿路線取消後為「已取消」）。確認路線時，該批待處理訂單會改為「已指派」，避免同一批訂單被重複規劃；取消已確認路線（退回草稿）時，仍為「已指派」的訂單改回「待處理」。
- **碳排計算**：排放 = 距離 × 0.078 kgCO2e/km；油耗 = 距離 ÷ 52 km/L；基準（未合併）= 每筆訂單各自從路線起點往返一趟（起點→店家→收件人→起點）的距離總和 × 0.078；減碳量 = 基準 − 排放。每條路線僅一筆估算。期中文件未定義基準公式，本實作採用「每單各自往返」作為比較基準，理由見 `src/services/CarbonCalculator.js` 註解。基準距離與路線距離口徑一致：皆優先用 OSRM 道路距離，OSRM 不可用時退回 haversine。**只有「已確認」的路線可以估算**，草稿路線回 400。
- **儀表板統計範圍**：總距離統計「所有未取消路線」；總排放／總減碳只統計「已有碳排估算的路線」；路線數統計未取消的路線。
- **種子資料**：每筆模擬訂單的收件人座標落在自家店家約 1.5 公里內（符合真實外送距離），店家座標隨機分布於台北市中心陸地區域（緯度 25.03–25.10，經度 121.50–121.58）。舊範圍（25.02–25.30，121.40–121.57）涵蓋淡水外海，點會落在海裡、地圖外，2026-12-11 已修正。
- **ESG 報告**：累計非取消模擬訂單 ≥ 500 筆才可產生，編號 `ESG-YYYYMMDD-###`。若自上一份報告後沒有新的估算資料，產生會被拒絕（409），避免重複產生內容完全相同的報告。報告詳情可下載摘要（.txt）。

## 介面設計（2026-12-11 改版）
- 生態綠視覺識別：深綠主色、葉形標誌、薄荷綠背景；顏色意義全站一致——綠＝低碳／已確認／可用，琥珀＝草稿／待處理／忙碌，紅＝已取消／錯誤。
- 儀表板以減碳數字為主角（總減碳、總排放、總距離、路線數、訂單數，皆附單位），並有「一鍵示範」按鈕（隨機選 5 筆 → 規劃 → 確認 → 估算，步驟 ①–④）。
- 路徑規劃以地圖為主角：左側為操作與停靠順序清單，右側為大地圖；地圖附圖例（紅色數字＝收件人、黑點＝店家）與道路／直線示意標示。
- 訂單管理可搜尋（單號／店家／收件人）、狀態篩選、每頁 20 筆；碳排頁顯示公式與外送員姓名；ESG 詳情為中文卡片（台灣時間）；係數頁說明每筆係數的角色與算式。
- 全部表格可橫向捲動、數字不換行；手機版地圖與按鈕放大。

## 碳排係數來源
1. 燃油機車每公里碳排係數 0.078 kgCO2e/km — 環境部《淨零綠生活行動指引》運具每人每公里排放量（燃油機車），生效日 2023-04-01。
2. 噴射引擎機車平均油耗 52 km/L — 環境部 機車第五期排放標準 標準行車型態測試（噴射引擎機車每公升汽油可行駛52公里），生效日 2009-01-08。

兩個係數來自環境部**不同的出版品**，彼此**不是**由對方推導而來；皆可在 `carbon_factors` 資料表中設定（取啟用中的最新生效日）。

## 不做實體刪除規則
`carbon_estimates`、`esg_reports` 不做實體刪除，DELETE 僅設定 `deleted_at`。碳排係數以 `is_active=0` 停用。訂單、外送員只有在沒有任何碳排估算關聯時才可刪除，否則回應 400；訂單若被任何未取消路線引用（即使尚無估算）也不可刪除，否則回應 400。

## 部署到 Render（公開連結）
- Render Dashboard > New > Blueprint，連接 `413631622-tku/lowcarbon-delivery-system`，使用本專案的 `render.yaml`。
- Build：`npm install`；Start：`npm run seed && npm start`（免費方案檔案系統為暫時性，每次啟動都會重新執行可重複的種子資料，500 筆模擬訂單、5 位外送員、2 個係數、2 個示範帳號都會重建；示範期間建立的路線／估算／報告在重啟後不會保留，這是免費方案的已知限制）。
- 環境變數由 `render.yaml` 設定：`NODE_ENV=production`、`SESSION_SECRET`（自動產生）、`DB_PATH=data/app.db`；`PORT` 由 Render 自動注入。
- 部署完成後以 `admin / admin123` 登入測試，確認儀表板顯示 500 筆訂單。

## Postgres / MySQL 移植備註
- SQLite 型別 INTEGER / REAL / TEXT 可對應至對應的整數 / 浮點 / 文字型別。
- `delivery_routes.stop_order`（JSON 文字）可改為 JSON / JSONB。
- `carbon_factors.is_active`（INTEGER）可改為 BOOLEAN。
- 自動遞增主鍵可改為 SERIAL（Postgres）/ AUTO_INCREMENT（MySQL）。
