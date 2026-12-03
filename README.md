# P15 價格貼紙快印 App 專案維護文件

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
