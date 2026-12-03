# P15 價格貼紙快印：開發過程紀錄

> 用途：在新的對話中接續開發時，先把這份檔案交給 AI 助理閱讀，就能掌握背景、已做的決定與目前狀態。
> 最後更新：2026-12-04（台北時間）

## 給接手者的快速摘要

- **目標**：店內 Android 手機／平板連線凝優 Marklife **P15** 藍牙標籤機，「輸入價格就照固定模板印貼紙」，比原廠 App 更簡單；並以 App 形式使用。
- **成品**：單一 `index.html` 網頁 App（PWA，可安裝），放在 GitHub Pages：https://kuohankp-source.github.io/bluetooth01/
- **程式庫**：`kuohankp-source/bluetooth01`，所有程式在分支 **`claude/project-thread-j22l4g`**（沒有 `main`；Pages 直接發布此分支）。
- **兩個分頁**：
  1. **標價列印**：只印 `$金額`。
  2. **商品上架**：輸入 SKU → 從 Google 試算表查出資料 → 印安全帽上架貼紙（上方小字：存貨本頁碼／品名前 3 字／顏色前 3 字；下方：價格）。
- **資料**：Google 試算表「A01店面標籤列印」/「商品」，透過綁在該試算表的 Apps Script（`google-apps-script/Code.gs`）唯讀查詢。
- **驗證**：沿用「店面知識系統」（同網域 `/knowledge/`）存在 localStorage 的裝置 token `sanada_device_token`，Apps Script 到知識系統試算表的 `devices` 工作表核對。
- 詳細技術說明見 `docs/MAINTENANCE.md`。

## 重要識別資訊

| 項目 | 值 |
| :--- | :--- |
| 線上網址 | https://kuohankp-source.github.io/bluetooth01/ |
| GitHub repo / 分支 | `kuohankp-source/bluetooth01` / `claude/project-thread-j22l4g` |
| 商品試算表 | 「A01店面標籤列印」ID `1UqU6sFzJgP4jFem599b2y_RLo6qDeXVP1bIe9nGQsjg`，工作表「商品」 |
| 店面知識系統試算表 | 「店面知識系統」ID `1n-mmjrAKAPaqDUJbyx-R-F1glmZSWTUciqeU0jmkL0A`，工作表 `devices` |
| 店面知識系統網頁 | https://kuohankp-source.github.io/knowledge/（repo `kuohankp-source/knowledge`） |
| Apps Script 部署網址 | `https://script.google.com/macros/s/AKfycbwPYSiRAY8FqdiqiB-Ce7CtkEa_7ux-Yfn6Zt4Ohri0tHx1BVMPk3djP9kYi8kFoSYcFA/exec` |
| 印表機藍牙名稱 | `P15_C77F_BLE` |
| 貼紙 | 12 × 30 mm，203 DPI，畫布 240 × 96 px |

## 使用者（店長）的偏好與決定

這些是開發中明確說過的要求，修改時請維持：

1. **App 只裝在店內的手機與平板**，店員不會用私人手機。
2. **店員不能改設定或版面**：上架頁沒有連線設定、沒有可勾選的欄位、沒有說明小字；格式由店長請開發者在程式裡改。
3. **千分位逗號每次開啟都預設不勾選**（功能保留，但不記住）。
4. **上架頁保持單純**：只查詢與列印，**不處理位置／區域**（曾做過「存貨區 → 展示區」寫回試算表，已依要求移除）。
5. **上架貼紙格式固定**：上方「存貨本頁碼　品名前 3 字　顏色前 3 字」，下方價格。
6. **價格字體**：Times New Roman、不要粗體。上架貼紙價格較小（最大 48 px）；標價列印價格「再大一點點」（最大 58 px）。
7. **上方小字不要太粗太密**：考量感熱紙久了會糊，改成中等字重 500、字距 1 px。
8. **裝置驗證沿用知識系統的裝置碼**，不另設密碼、不需要人員帳密。
9. 存貨本頁碼目前只有安全帽有；這張上架貼紙專門給安全帽用，其他類別之後再處理。

## 開發時間線

所有日期為 2026-12-03 至 12-04（台北時間）。

| 階段 | 內容 | Commit |
| :--- | :--- | :--- |
| 1. 起點 | 使用者已有一份由其他 AI 產生的 `p15_price_printer.html` 與維護文件。檢查後確認協議與 thermoprint 逆向文件一致，修了 3 個小問題：通知監聽順序（避免漏接初始 credit）、TX 不支援免回應寫入時的備援、字型載入後重畫。推上 GitHub，使用者開啟 Pages。**實機列印成功、方向正確。** | `84f3750` |
| 2. 分頁與上架 | 加入「標價列印／商品上架」分頁；千分位預設改為不勾選；上架頁可查 SKU、填頁碼、把位置改成展示區並寫回試算表、留上架紀錄；資料來源支援 Google 試算表（Apps Script + 共用密碼）與匯入 Excel/CSV。 | `0e06131` |
| 3. 簡化與裝置碼 | 使用者要求先不碰位置／區域；並希望沿用知識系統的裝置碼。移除位置、紀錄、本機匯入；改讀 `sanada_device_token`，Apps Script 到 `devices` 工作表核對 `token` + `active`。 | `2efa910` |
| 4. 對應真實試算表 | 將「工作表1」改名為「商品」，表頭改為 `SKU、廠牌、型號、品名、顏色、尺寸、價格、種類碼、安全帽、存貨本頁碼`（原為 編碼1、廠商、售價1、編碼是否為安全帽、紙本存貨本頁碼 等）。共 4,776 筆，SKU 無重複。App 讀尺寸與頁碼。 | `b195925` |
| 5. 顏色取前 3 字 | 依使用者確認：貼紙小字的品名與顏色都只取前 3 字。 | `0264a0a` |
| 6. 部署網址 | 使用者部署 Apps Script，網址寫入 `DEFAULT_SHEET_API`。 | `770f909` |
| 7. 鎖定給店員 | 移除連線設定、欄位選擇器與說明小字；頁碼改為查詢結果中唯讀顯示。發現使用者部署的是舊版 Code.gs（沒回傳尺寸／頁碼），請其更新並以「新版本」重新部署。 | `a8e30b2` |
| 8. 價格字體 | 上架貼紙價格：縮小、不粗體、Times New Roman（Android 以 Tinos 替代）。**實機列印效果良好。** | `7d36406` |
| 9. 小字防糊 | 上方小字由粗體 700 改中等 500、加 1 px 字距、段落間加寬。**實機確認 OK。** | `0eab49c` |
| 10. 可安裝 App | 新增 `manifest.webmanifest`、`icons/`、`sw.js`（離線快取）與「安裝」按鈕；標價列印價格改 Times New Roman 一般粗細、最大 58 px。用 Chrome 的安裝檢查驗證無錯誤，離線可開啟。 | `efe3022` |
| 11. 文件 | 門市人員使用手冊（Word）、維護手冊、本開發紀錄。 | 見 git log |

## 已知限制與注意事項

- **只支援 Android Chrome**：iPhone 與其他瀏覽器沒有網頁藍牙；LINE／Facebook 內建瀏覽器無法藍牙、無法安裝。
- **每次改 `index.html` 都要把 `sw.js` 的 `CACHE_VERSION` 加 1**，否則已安裝裝置可能停在舊版。
- **Apps Script 改版要用「管理部署作業 → 編輯 → 新版本」**，網址才不會變。
- 雲端開發環境連不到 `script.google.com` 與 `github.io`，無法直接測線上查詢；過去都用模擬資料測試，再請店長實機確認。
- 知識系統的 token 鍵名若改變，或知識系統搬離 `kuohankp-source.github.io`，本 App 的裝置驗證會失效。
- 商品資料中有少數價格為空白或負數（例如 -100），App 會拒印。
- 約 2,442 筆（非安全帽）沒有存貨本頁碼。

## 可能的下一步

- 非安全帽商品的頁碼與貼紙格式。
- 需要時恢復「上架時把位置改為展示區並記錄」的功能（可參考 commit `0e06131` 的寫法）。
- 建立 `main` 分支並把 GitHub Pages 改為發布 `main`。
- 若要上架 Google Play，可用 Trusted Web Activity（Bubblewrap）把這個 PWA 包成 APK；TWA 由 Chrome 執行，預期網頁藍牙仍可使用，但需實機確認。

## 接續開發時的建議做法

1. 先讀本檔與 `docs/MAINTENANCE.md`。
2. 直接修改 repo 中的 `index.html`（單一檔案，無建置步驟）。開發過程中曾用暫存腳本組裝分頁程式碼，但現在 repo 裡的 `index.html` 就是唯一的原始碼。
3. 修改後：改 `sw.js` 的 `CACHE_VERSION` → commit → push 到 `claude/project-thread-j22l4g` → 等 1～2 分鐘 → 請店長用店內裝置重新開啟測試。
4. 動到試算表欄位時，同步檢查 `Code.gs` 的 `COLUMNS`，並請店長重新部署新版本。
