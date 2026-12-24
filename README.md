# P15 價格貼紙快印 App 專案維護文件

> 這是早期筆記，貼紙版面與後端設定已搬到 `stickers.js`、`backend.js`。最新說明請看 [`docs/MAINTENANCE.md`](docs/MAINTENANCE.md)。

本文件說明 `p15_price_printer.html` 專案的系統規格、藍牙列印協議、程式碼結構與後續維護／客製化指南，方便日後擴充模板或部署更新。

## 1. 專案總覽與需求規格

| 項目 | 規格說明 |
| :--- | :--- |
| 目標印表機 | 凝優 / Marklife P15 系列（藍牙廣播名稱如 `P15_C77F_BLE`） |
| 執行環境 | Android 手機 Chrome 瀏覽器（需透過 `HTTPS` 網址開啟以啟用 Web Bluetooth API） |
| 貼紙尺寸與解析度 | `12 × 30 mm`，203 DPI（`8 dots/mm`），對應畫布尺寸 `96 × 240 px` |
| 固定貼紙模板 | `$` ＋ 輸入金額（支援千分位逗號開關、字體大小調整、180° 旋轉） |
| 單頁應用程式檔案 | `index.html`（單一 HTML 檔，免建置工具與後端伺服器） |

## 2. 技術架構與狀態管理

* **前端介面**：透過 CDN 載入 Tailwind CSS (`3.4.17`) 與 Lucide Icons (`0.460.0`)，採用行動裝置優先的單欄版面與內建數字鍵盤。
* **畫布渲染 (`#labelCanvas`)**：預覽畫布為橫向 `240 × 96 px`（30 mm 寬 × 12 mm 高），即時繪製置中價格文字並自動縮放字級以避免超出邊界。
* **本機偏好紀錄 (`localStorage`)**：以鍵名 `p15_price_app_v1` 儲存以下設定與最近 8 筆列印金額（已包裹 `try/catch` 避免無痕或受限環境報錯）：
  * `history`：最近列印過的純數字金額陣列（最多 8 筆）。
  * `useComma`：是否顯示千分位逗號（預設 `true`）。
  * `flip180`：是否將貼紙旋轉 180° 列印（預設 `false`）。
  * `density`：列印濃度（`1` 淡、`2` 標準、`3` 深，預設 `3`）。
  * `fontScale`：字體縮放比例（`0.85` 適中、`1` 最大，預設 `1`）。

## 3. 藍牙連線與 L11 列印協議

本專案依據開源逆向工程文件 [thermoprint REVERSE_ENGINEERING.md](https://github.com/tomLadder/thermoprint/blob/main/REVERSE_ENGINEERING.md) 實作 Marklife / 凝優 P15 的 **L11 二進位協議**。

### 3.1 BLE GATT UUID 設定

| 角色 | 主要服務 UUID | 備援服務 UUID |
| :--- | :--- | :--- |
| Service | `0000ff00-0000-1000-8000-00805f9b34fb` | `49535343-fe7d-4ae5-8fa9-9fafd205e455` |
| RX（Notify：印表機 → 手機） | `0000ff01-0000-1000-8000-00805f9b34fb` | `49535343-1e4d-4bd9-ba61-23c647249616` |
| TX（Write：手機 → 印表機） | `0000ff02-0000-1000-8000-00805f9b34fb` | `49535343-8841-43f4-a8d4-ecbe34729bb3` |
| CX（Control：流控與 MTU） | `0000ff03-0000-1000-8000-00805f9b34fb` | — |

### 3.2 流量控制與狀態回傳

* **分包與 Credit 流控 (`sendBytes`)**：`P15_` 裝置單次寫入上限設為 `95 bytes`，每次寫入消耗 1 個 `credit`（初始為 `4`）並間隔 `30 ms`；CX 特徵收到 `[0x01, count]` 時補充 `credit`。若超過 `1000 ms` 未收到補充則強制恢復 `credit = 1` 避免卡死。
* **異常狀態碼 (`handleRxNotification`)**：當 RX 收到 `[0xFF, code]` 時對應以下訊息：`0x01` 缺紙、`0x02` 上蓋未關緊、`0x03` 印字頭過熱、`0x04` 電量過低、`0x05` 上蓋已關閉。
* **列印完成確認**：印表機在單張列印結束後會透過 RX 回傳首字元 `0xAA`、`0x4F` (`'O'`) 或 `0x4B` (`'K'`)，程式於 `waitForPrintAck()` 收到確認後才接續列印下一張。

### 3.3 影像旋轉與點陣打包 (`encodeBitmapForP15`)

1. P15 印字頭寬度為 `12 mm`（`96 px`，每列 `12 bytes`），標籤紙沿 `30 mm`（`240 px`）方向出紙。
2. 程式會將螢幕上的橫向預覽畫布（`240 × 96`）順時針旋轉 90° 成直向（`96 × 240`）。
3. 依據灰階亮度（`0.299R + 0.587G + 0.114B < 140`）轉為 1-bit 黑白點陣，採 **MSB First** 打包（`1` 代表列印黑點、`0` 代表留白）。
4. 單張列印指令依序送出：設定濃度 `1F 70 02 <density>` → 喚醒（15 個 `0x00`）→ 啟用 `10 FF F1 02` → 點陣資料 `1D 76 30 00 <wl> <wh> <hl> <hh> <data>` → 走紙定位 `1D 0C` → 結束 `10 FF F1 45`。

## 4. 後續維護與客製化修改指南

### 4.1 更換其他貼紙尺寸

若日後改用 `12 × 40 mm` 或其他長度貼紙，只需修改 `index.html` 中的兩個地方：

1. HTML `#labelCanvas` 標籤屬性：將 `width="240" height="96"` 依 `毫米 × 8` 調整（例如 `12 × 40 mm` 為 `width="320" height="96"`）。
2. JS 常數：同步修改 `PRINTHEAD_WIDTH_PX`（寬度像素，12 mm 為 `96`）與 `LABEL_LENGTH_PX`（長度像素，40 mm 為 `320`）。

### 4.2 修改固定模板內容

目前版面繪製集中在 `renderLabelPreview()` 與 `formatPriceText()`：

* 若想將 `$` 改為 `NT$`，可直接修改 `formatPriceText()` 中的回傳字串前綴。
* 若想在價格上方加上固定店名或商品分類，可在 `renderLabelPreview()` 中將價格 `fillText` 的 Y 座標往下移，並在上方多畫一行較小字體的 `fillText`。

### 4.3 部署與實機測試步驟

1. **託管至 HTTPS 靜態空間**：將 `p15_price_printer.html` 重新命名為 `index.html`，上傳至 GitHub Pages、Cloudflare Pages 或 Netlify Drop，取得 `https://...` 專屬網址。
2. **手機端操作**：使用 Android 手機的 Chrome 瀏覽器開啟該網址（可透過 Chrome 選單「加到主畫面」變成類 App 圖示）。
3. **連線與列印**：開啟 P15 電源與手機藍牙（Android 舊版系統需一併開啟定位權限），點選右上角「連線 P15」選擇 `P15_C77F_BLE`，即可輸入金額進行單張或連印測試。

## 5. 分頁功能（2026-12 更新）

App 上方有兩個分頁：

* **標價列印**：原本的價格貼紙。千分位逗號每次開啟都預設「不勾選」，需要時可在設定裡打開（不會被記住）。
* **商品上架**：店員輸入 SKU 查出廠牌、型號、編碼、品名、顏色、價格，填入紙本存貨本頁碼後列印上架貼紙。此頁只查詢、不修改試算表（目前不處理位置或區域）。

### 5.1 上架貼紙模板

貼紙同樣是 `12 × 30 mm`，由 `renderShelfPreview()` 繪製：

* 上方 1/3（約 4 mm）：給店員看的小字，固定為「存貨本頁碼」「品名前 3 字」「顏色前 3 字」（括號和其中內容不印，例如 `E07   維尼3   奶茶`），中等字重（500）並加 1 點字距，避免感熱紙久了筆畫糊在一起。店員無法修改，要調整請改 `smallText()`。
* 下方 2/3：價格，Times New Roman 一般粗細（Android 沒有內建，會載入字形相同的 Tinos），最大 48 px，太長會自動縮小。
* 「旋轉 180°」「列印濃度」與標價列印頁共用。

### 5.2 裝置驗證（沿用店面知識系統）

* 店面知識系統（`https://kuohankp-source.github.io/knowledge/`）登記裝置後，會把 token 存在瀏覽器 `localStorage` 的 `sanada_device_token`。本 App 與它同在 `kuohankp-source.github.io` 網域，因此直接讀取同一個 token，不需要再登記或輸入密碼。
* 每次查詢時，`google-apps-script/Code.gs` 會到「店面知識系統」試算表的 `devices` 工作表比對 token，且 `active` 必須為 `TRUE`（結果快取 60 秒）。
* 停用裝置：在 `devices` 工作表把該裝置的 `active` 改成 `FALSE` 或清空 token，知識系統和本 App 會同時失效。
* 尚未登記的裝置會在「商品上架」頁看到提示，並附上知識系統連結。

### 5.3 商品試算表設定

1. 商品試算表為「A01店面標籤列印」的「商品」工作表，第一列表頭：`SKU、廠牌、型號、品名、顏色、尺寸、價格、種類碼、安全帽、存貨本頁碼`。App 會讀取 SKU、廠牌、型號、品名、顏色、尺寸、價格與存貨本頁碼；頁碼直接顯示在查詢結果中。
2. 在商品試算表點「擴充功能 → Apps Script」，把 [`google-apps-script/Code.gs`](google-apps-script/Code.gs) 全部貼上並儲存。
3. 「部署 → 新增部署作業 → 類型：網頁應用程式」，執行身分選「我」，存取權選「所有人」，按部署並允許授權（需要讀取商品試算表和店面知識系統試算表）。
4. 部署網址寫在 `index.html` 的 `DEFAULT_SHEET_API`，所有裝置自動使用，店員不需設定。重新部署時請用「管理部署作業 → 編輯 → 新版本」，網址才會維持不變。

> 修改 `Code.gs` 後要「管理部署作業 → 編輯 → 版本選新版本」才會生效。

## 6. 安裝成 App（PWA）

本頁面已具備可安裝 App 的條件：`manifest.webmanifest`（名稱、圖示、獨立視窗）、`icons/`、`sw.js`（離線快取）。

* **安裝方式**：用 Android 的 **Chrome** 開啟 `https://kuohankp-source.github.io/bluetooth01/`，右上角出現「安裝」按鈕時點它；或 Chrome 選單 →「安裝應用程式／加到主畫面」。安裝後會像一般 App 一樣有獨立圖示、全螢幕開啟。
* **常見安裝失敗原因**：
  1. 用 LINE、Facebook 等 App 內建瀏覽器開啟（無法安裝，也不支援藍牙）→ 請點「用 Chrome 開啟」。
  2. 用三星網際網路或其他瀏覽器 → 請改用 Chrome（網頁藍牙也只有 Chrome 支援）。
  3. 頁面本身沒有 manifest（例如舊版本頁或其他網站）→ 只能建立「捷徑」，打開時仍是瀏覽器分頁。
  4. 已經安裝過 → Chrome 不會再顯示安裝按鈕，直接從主畫面開啟即可。
* **離線**：裝置離線時仍可開啟 App、使用「標價列印」連線 P15 列印；「商品上架」查詢需要網路。
* **更新**：每次修改 `index.html` 或圖示後，請把 `sw.js` 的 `CACHE_VERSION` 加 1（例如 `p15-v2`），已安裝的裝置下次開啟（連網時）就會拿到新版。
* 與店面知識系統同網域但為不同 App（scope 分別是 `/bluetooth01/` 與 `/knowledge/`），互不影響；裝置 token 仍然共用。
