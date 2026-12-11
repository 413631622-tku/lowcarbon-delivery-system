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

## 5. 尚未測試
- 前端在瀏覽器中的實際操作與 Leaflet 地圖顯示（subagent 無法操作即時瀏覽器；僅確認 HTML/JS 檔案正確回傳、Leaflet 1.9.4 CDN 引用存在、未登入時導向登入頁）。需在部署後以真實瀏覽器點測。
- 公開 URL 部署（Render 等）——不在本次任務範圍內。

## 6. 測試後狀態
資料庫已重建為乾淨種子狀態：500 筆訂單、5 位外送員、2 筆係數、2 個示範帳號，0 條路線／估算／報告。
