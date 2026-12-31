# P15 價格貼紙快印：維護手冊

最後更新：2026-12-24

本手冊給負責維護這個 App 的人看，說明系統由哪些部分組成、資料怎麼流動、常見修改要改哪裡，以及出問題時怎麼查。門市人員的操作請看《門市人員使用手冊》。

---

## 1. 系統總覽

| 項目 | 內容 |
| :--- | :--- |
| 用途 | 店內手機／平板連線 P15 藍牙標籤機，列印 12 × 30 mm 價格貼紙與安全帽上架貼紙 |
| 線上網址 | https://kuohankp-source.github.io/bluetooth01/ |
| 程式庫 | GitHub `kuohankp-source/bluetooth01`，分支 `claude/project-thread-j22l4g`（目前沒有 `main` 分支，GitHub Pages 直接發布這個分支） |
| 印表機 | 凝優／Marklife P15，藍牙名稱如 `P15_C77F_BLE` |
| 執行環境 | Android 的 **Chrome**（網頁藍牙只有 Chrome 支援；iPhone 不支援） |
| 商品資料 | Google 試算表「A01店面標籤列印」的「商品」工作表 |
| 裝置驗證 | 一次性裝置碼（「標籤裝置」工作表，見 [`FIREBASE.md`](FIREBASE.md)），也接受「店面知識系統」登記過的裝置（`devices` 工作表） |
| 後端 | 綁在商品試算表上的 Google Apps Script 網頁應用程式：查商品（唯讀）、寫入與讀取「列印紀錄」 |

```
 店內 Android 裝置（Chrome / 已安裝的 App）
 ┌────────────────────────────────────────────┐
 │ index.html                                  │
 │  ├ 標價列印分頁 ──────────────┐             │
 │  ├ 商品上架分頁 ──┐           │ 網頁藍牙    │
 │  └ localStorage   │           ▼             │
 │     sanada_device_token   P15 標籤機        │
 └───────────────────┼─────────────────────────┘
                     │ GET ?action=lookup&sku=…&deviceToken=…
                     ▼
   Google Apps Script（Code.gs，綁在 A01店面標籤列印）
     ├─ 核對 token → 店面知識系統試算表 / devices 工作表
     └─ 讀取商品 → A01店面標籤列印 / 商品 工作表
```

## 2. 檔案結構

| 檔案 | 說明 |
| :--- | :--- |
| `index.html` | 店員用的 App（畫面、藍牙列印流程，免建置）。Tailwind、Lucide 圖示、Google 字型由 CDN 載入。 |
| `stickers.js` | 三種貼紙的版面（標價、上架第一張、上架第二張 QR）。App 與列印紀錄頁共用。 |
| `backend.js` | Apps Script 網址（`SHEET_API`）、裝置 token、呼叫後端。 |
| `products.js` | 查商品：Firebase → 試算表 → 裝置裡存的資料。見 [`FIREBASE.md`](FIREBASE.md)。 |
| `scanner.js` | 鏡頭掃 QR：優先用 Chrome 內建功能，沒有時改用 `vendor/jsQR`。只讀白框內的畫面，讀到的文字交給 `index.html` 處理。 |
| `print-log.js` | 列印紀錄的裝置暫存與補傳。 |
| `batch.js` | 整批列印：進度、中斷後接著印、寫列印紀錄。`reprice.js`、`sku-list.js`、`ear-list.js` 共用。 |
| `reprice.js` | 「改價」分頁：勾選、列印前預覽、回報結果。 |
| `sku-list.js` | 「商品上架」的「貼上 SKU 清單」：讀清單、核對商品、勾選。 |
| `ear-list.js` | 「常用耳邊清單」分頁：讀清單、勾選、填張數。 |
| `log.html` | 列印紀錄查詢頁，給店長用。店員 App 沒有連結。 |
| `manifest.webmanifest` | 可安裝 App 的設定：名稱、圖示、獨立視窗、scope `/bluetooth01/`。 |
| `sw.js` | Service worker：離線快取 App 本身與 CDN 資源；不快取商品查詢。 |
| `qr-test.html` | QR 貼紙測試頁（第二張貼紙）：手動輸入 SKU 與標記（大、小或其他短字，可留白），列印 8 mm／10.5 mm 兩種 QR，並可用鏡頭試掃。與 `index.html` 不共用程式碼，店員畫面沒有連結。測試結束後可整頁移除。 |
| `vendor/` | QR 產生（qrcode-generator，MIT；App 也使用，不可移除）與備援掃描程式（jsQR，Apache-2.0；App 也使用，不可移除）。 |
| `icons/` | App 圖示（192、512、maskable 512、Apple 180）。 |
| `google-apps-script/Code.gs` | 商品查詢後端，貼在商品試算表的 Apps Script 中部署。 |
| `google-apps-script/PriceList.gs` | 「改價清單」後端。和 `Code.gs` 放在同一個 Apps Script 專案。 |
| `google-apps-script/Firebase.gs` | 把商品同步到 Firebase、讓裝置可以讀取。和 `Code.gs` 放在同一個 Apps Script 專案。 |
| `google-apps-script/Devices.gs` | 一次性裝置碼：發碼、啟用、停用、重設。 |
| `google-apps-script/appsscript.json` | Apps Script 的授權範圍。新增 Google 服務時要一起改。 |
| `firestore.rules` | 要加進 Firebase 專案的權限規則。 |
| `README.md` | 早期的維護筆記與藍牙協議說明（與本手冊部分重複）。 |
| `docs/` | 本維護手冊、開發過程紀錄。 |

## 3. 發布與更新流程

1. 修改 `index.html`（或其他檔案）。
2. **把 `sw.js` 第 3 行的 `CACHE_VERSION` 加 1**（例如 `p15-v2` → `p15-v3`）。沒改的話，已安裝的裝置可能繼續顯示舊版。
3. Commit 並 push 到 `claude/project-thread-j22l4g`。GitHub Pages 約 1～2 分鐘後更新。
4. 裝置連網時重新開啟 App（或在 Chrome 重新整理）即可拿到新版。

GitHub Pages 設定位置：GitHub repo → Settings → Pages → Source「Deploy from a branch」→ `claude/project-thread-j22l4g` / `(root)`。日後若建立 `main` 分支並合併，記得把 Pages 改成 `main`。

### 修改 Apps Script（Code.gs）後

1. 開啟「A01店面標籤列印」→ 擴充功能 → Apps Script，貼上新的 `Code.gs`，儲存。
2. 部署 → **管理部署作業** → 編輯（鉛筆）→ 版本選「新版本」→ 部署。
3. **不要按「新增部署作業」**，那會產生新網址，App 就會連到舊版或連不上。若網址真的變了，要更新 `backend.js` 的 `SHEET_API`。

目前部署網址（寫在 `backend.js` 的 `SHEET_API`）：

```
https://script.google.com/macros/s/AKfycbwPYSiRAY8FqdiqiB-Ce7CtkEa_7ux-Yfn6Zt4Ohri0tHx1BVMPk3djP9kYi8kFoSYcFA/exec
```

## 4. 商品試算表

試算表：「A01店面標籤列印」（ID `1UqU6sFzJgP4jFem599b2y_RLo6qDeXVP1bIe9nGQsjg`），工作表名稱必須是 **商品**（`Code.gs` 的 `PRODUCT_SHEET`）。

| 欄 | 表頭 | App 用途 |
| :-- | :--- | :--- |
| A | SKU | 查詢鍵（例如 `E059`），不分大小寫；查不到完全相符時，改用「包含」比對，最多列 8 筆 |
| B | 廠牌 | 查詢結果顯示；雨衣貼紙印在頁碼下面 |
| C | 型號 | 查詢結果顯示 |
| D | 品名 | 查詢結果；貼紙印前 3 字（先去掉括號和其中內容） |
| E | 顏色 | 查詢結果；貼紙印前 3 字（先去掉括號和其中內容） |
| F | 尺寸 | 查詢結果顯示；雨衣貼紙第二張的大字 |
| G | 價格 | 貼紙大字；`1,280`、`$1280` 都可，小數會四捨五入；空白或負數時 App 拒印 |
| H | 種類碼 | 決定貼紙格式：`16.雨衣`、`17.雨鞋套` 用雨衣格式，其他用安全帽格式 |
| I | 安全帽 | 目前未使用 |
| J | 存貨本頁碼 | 查詢結果；貼紙小字第一段（例如 `E07`）。目前只有安全帽有頁碼 |
| K | 標記 | 第二張貼紙 SKU 下方的標記，空白就不印。下拉選單有五種色塊，也可以打其他文字，填什麼印什麼（字越多印得越小，建議 6 字內） |

- 表頭名稱由 `Code.gs` 的 `COLUMNS` 對照，也接受部分同義字（如 貨號、品牌、售價、頁碼）。**改表頭前先確認 `COLUMNS` 裡有對應名稱。**
- 欄位順序可以調整，程式是依表頭名稱找欄位。
- 資料以「顯示值」讀取（`getDisplayValues`），儲存格格式會影響讀到的文字。

## 5. 裝置驗證（沿用店面知識系統）

- 店面知識系統網址 `https://kuohankp-source.github.io/knowledge/`，與本 App 同網域，因此瀏覽器的 `localStorage` 共用。
- 知識系統登記裝置後，會把 token 存在 `localStorage['sanada_device_token']`（JSON 字串），裝置資訊存在 `sanada_device_info`（含 `label`）。本 App 直接讀取，不需另外登記。
- `Code.gs` 每次查詢都會開啟店面知識系統試算表（ID `1n-mmjrAKAPaqDUJbyx-R-F1glmZSWTUciqeU0jmkL0A`）的 `devices` 工作表，找 `token` 相符且 `active` 為 `TRUE` 的列，相符才回傳資料。token 可存明碼或 SHA-256 雜湊，兩種都會比對。結果快取 60 秒。
- **停用裝置**：在 `devices` 把該列 `active` 改成 `FALSE`，或清空 `token`。知識系統與本 App 同時失效（本 App 最多延遲 60 秒）。
- **新裝置**：先在知識系統用裝置碼登記，再開本 App 即可。
- 若知識系統日後改了 localStorage 的鍵名，要同步修改 `backend.js` 的 `TOKEN_KEY`／`INFO_KEY`。若知識系統搬到別的網域，本 App 將讀不到 token，需要改成自行登記裝置。

### Apps Script API

| 呼叫 | 回應 |
| :--- | :--- |
| `GET …/exec?action=ping&deviceToken=…` | `{ ok: true, device: {label, store}, count }` |
| `GET …/exec?action=lookup&sku=E059&deviceToken=…` | `{ ok: true, items: [{sku, brand, model, name, color, size, price, page, mark}] }` |
| `POST …/exec`，內容 `{action:"log", deviceToken, records:[…]}` | `{ ok: true, saved: [紀錄編號] }` |
| `GET …/exec?action=logs&days=7&deviceToken=…`（`days=0` 為全部） | `{ ok: true, rows: […], prices: {SKU: 現價}, truncated }` |
| `POST …/exec`，內容 `{action:"prices", deviceToken}`（GET 也可以） | `{ ok: true, store, items: [{key, sku, name, color, model, page, mark, old, price, date, live, state, printed}] }` |
| `POST …/exec`，內容 `{action:"pricemark", deviceToken, marks:[{key, state, printed, ago}]}` | `{ ok: true }` |
| token 無效或停用 | `{ ok: false, error: "device_invalid" }` |

Apps Script 部署設定：執行身分「我」、存取權「所有人」。授權時需允許讀取兩份試算表。

### 列印紀錄

- 每次列印寫一列到同一份試算表的「列印紀錄」工作表，第一次收到紀錄時自動建立。欄位順序由 `Code.gs` 的 `LOG_HEADER` 決定，**請勿調換或刪除欄位**；要整理請另外複製一份。
- 記錄列印時間、店、裝置、貼紙種類、SKU、品名、顏色、印出的價格、各種張數、是否重印、標籤機狀況。店和裝置來自 `devices` 工作表的 `store`、`label`，不是 App 自己填的。
- 不記錄人名。Hank 決定用店、裝置、時間對照班表。
- 紀錄先存在裝置（`p15_print_log_queue_v1`），後端確認後才刪除。斷網或後端尚未更新時會保留，恢復連線、重新開啟 App 或每 60 秒重試。重送靠「紀錄編號」去除重複。
- 列印時間用「幾毫秒前印的」由伺服器回推，不受裝置時鐘不準影響。
- 紀錄代表已送到標籤機，不保證印得清楚。標籤機回報缺紙、上蓋未關或過熱時會停止該次列印，並寫在「備註」。
- 查詢頁：`https://kuohankp-source.github.io/bluetooth01/log.html`，需使用已登記的裝置與瀏覽器。最多往回讀 5000 列（`LOG_READ_LIMIT`），更早的請直接看試算表。

### 改價清單

**第一次設定**

先完成 [`FIREBASE.md`](FIREBASE.md) 的設定（`Firebase.gs`、`Devices.gs`、`appsscript.json` 都已貼上，並按過「啟用同步與裝置碼」）。

1. 開啟「A01店面標籤列印」→ 擴充功能 → Apps Script。更新 `Code.gs`，另外新增檔案 `PriceList.gs` 並貼上，儲存。其他檔案不用動。
2. 上方函式選單選 `setupPriceList`，按「執行」，依畫面授權。完成後會多出「改價清單」工作表和兩個觸發器。
3. 部署 → 管理部署作業 → 編輯 → 新版本 → 部署。先做第 2 步再部署。
4. 第 2 步要用按「啟用同步與裝置碼」的同一個 Google 帳號，改價才會立即同步。兩個設定都可以重複執行，不會互相刪除觸發器。

**規則**

- 店長填 SKU、新價格、生效日，核對自動帶出的品名和原價後，勾選「確認」。沒有勾選的列不會生效。打勾後又改內容，會自動取消勾選。
- 生效日當天清晨 4 點左右，新價格寫進「商品」，再呼叫 `syncProducts_(false)` 同步到 Firebase（有「同步狀態」工作表才會）。生效日填當天，打勾後立即生效。清晨觸發器沒跑到時，第一個打開 App 的裝置會補做。
- 已生效的列會鎖住，改了會自動還原。填錯價格時，在下面另加一列同一個 SKU、生效日填當天。舊的那列若還沒處理會變成「已有新價」。
- 生效時的內容記在「狀態」格的附註，請勿刪除附註。不需要的舊資料可以整列刪除。
- 到了生效日卻無法套用（例如 SKU 已不在商品表），狀態會顯示「沒有套用」，並寄信給設定觸發器的人。
- 各店欄位在「狀態」右邊，店名來自「標籤裝置」已啟用的裝置，加上知識系統 `devices` 工作表啟用中的裝置。之後新增的店，會在下一次有改價生效時自動補上欄位。同一家店在兩邊的店名要完全相同（目前是 S、D、M），否則會變成兩欄。
- V 是店長和老闆的手機，也有自己的欄位。不想列出某家店時，填進 `PL_SKIP_STORES`（例如 `['V']`），再部署新版本，並刪掉那一欄。那家店仍可查詢和試印，但不記錄處理結果。
- 店別來自 `verifyDevice_()`。之後更換裝置登記方式時，只要它仍回傳 `{ label, store }`，改價清單不用改。
- App 只有在清單有東西時才顯示「改價」分頁。處理完的商品保留 3 天（`PL_KEEP_DAYS`），可以再印或改回。
- 按列印後先出現預覽，同一款不管印幾張都只畫一張，張數用文字標示。按「開始列印」才會印。預覽期間清單有更新時，會要求再核對一次。
- 只印第一張標價。列印紀錄的貼紙種類是「改價標價」。

### 貼上 SKU 清單（`sku-list.js`）

「商品上架」→「貼上 SKU 清單」。貼上多個 SKU，核對後一次印完標價、QR 或兩張。只有 App 端，Apps Script 不用改。

- 一行一頂，格式是「SKU 品名 顏色」，也接受只有 SKU，用空格、逗號、頓號或換行分開。大小寫、全形、重複都可以。含「看不清」的行會略過。
- 認得的 SKU 格式寫在 `SKU`（`E059`、`HS59`、`AB123`、`E059A`）。**以後出現新格式的 SKU 要加在這裡。**
- 有附品名或顏色時會和商品資料比對，每個詞至少要有一半的字相同，否則提醒並且不預先勾選。
- 找不到的 SKU 可以改正。像 `B0S8` 這種容易看錯的字，會提示可能的 SKU（`guessFor()`）。
- 這台裝置 60 天內印過的 SKU 會提醒並且不預先勾選。
- 清單留在裝置上，直到按「清掉清單」。印之前若資料超過 10 分鐘，會重新查一次；價格有變時先停下來讓店員核對。
- 列印紀錄和「印一頂」相同：一頂一筆，種類是「標價＋QR」「只有標價」「只有 QR」。

### 常用耳邊清單（`ear-list.js`）

試算表「A01店面標籤列印」的「常用耳邊」工作表，第一列表頭：頁碼、廠牌、適用帽款、編碼、尺寸、價格。和「商品」一起同步到 Firebase（每天清晨一次，或在「同步狀態」勾「立即同步」），App 用 `Products.ears()` 讀取，見 [`FIREBASE.md`](FIREBASE.md)。改了工作表要等同步後 App 才會變。

- 一列一種，App 照試算表的順序排，相鄰且廠牌、帽款相同的列排成一組。
- 適用帽款有多個時用逗號（`,`、`，`）或頓號分開，例如 `803/P/W, K896`。貼紙上帽款之間印空格，換行只會在逗號的地方。
- 尺寸照試算表的內容印（例如 25mm、XL、王冠），不會自動加單位。
- 價格是這張工作表自己的，**「改價清單」不會更新它**。沒有價格或帽款的列不能勾選。
- 打開分頁時只檢查 Firebase 有沒有新的同步，有才下載。項數旁邊顯示同步時間。沒有網路時用裝置裡存的清單，並提醒核對價格。
- 工作表不見或表頭不對時，保留 Firebase 上一次的清單，商品照常同步，原因列在「同步狀態」。
- 列印紀錄的貼紙種類是「常用耳邊」，品名欄是「廠牌｜適用帽款」，顏色欄是尺寸；`log.html` 靠這個格式重畫貼紙。

### 走紙（重裝紙後對齊）

- 每個列印畫面都有「走紙」按鈕（HTML 屬性 `data-feed`，統一由 `index.html` 的 `feedPaper()` 處理），整批列印停住時的畫面也有。
- 指令：喚醒 → 啟用 → `1D 0C`（走到下一個間隙）→ 結束。和印一張貼紙相同，只是沒有圖，所以走完後紙的位置和印完一張之後一樣。
- 剛裝好的紙，印字頭可能停在貼紙中間，所以沒走紙的第一張會錯位，第二張起正常。

### App設定（店員看不到的設定）

試算表「A01店面標籤列印」的「App設定」工作表，第一次同步時自動建立：千分位逗號、列印濃度、標價字體大小、貼紙旋轉180度，全部門市共用。

- 和「商品」一起同步（清晨 5 點左右，或在「同步狀態」勾「立即同步」），存在 `label_catalog/meta` 的 `settings`。裝置打開 App 或查商品時更新。
- 沒有收到設定、或設定值不正確時，用預設值：不加逗號、濃度深、字體最大、不旋轉（`index.html` 的 `DEFAULT_SETTINGS`）。沒有網路時用上次收到的設定。
- 新增設定：`Firebase.gs` 的 `APP_SETTINGS` 和 `index.html` 的 `applySettings()` 都要改，並在工作表加一列。
- 更新 `Firebase.gs` 後要部署新版本。只存檔不部署的話，改價由裝置補做同步時會用舊程式，把 `settings` 清掉。

## 6. 貼紙版面

版面都在 `stickers.js`。`drawShelf()` 和 `drawQr()` 依商品的「種類碼」選格式：16（雨衣）、17（雨鞋套）用雨衣格式（`isRainwear()`），其他都用安全帽格式。

畫布為橫向 `240 × 96 px`（30 × 12 mm，203 DPI = 8 點／mm），列印前順時針旋轉 90° 成 `96 × 240`，再以灰階 < 140 轉黑白點陣。

### 標價列印（`drawPrice()`）

- 內容：`$` + 金額，置中。
- 字體：Times New Roman 一般粗細（`PRICE_FONT`），最大 `58 px ×「標價字體大小」`，太寬時自動縮小到最小 22 px。
- 千分位逗號：預設不加，由「App設定」控制。

### 耳邊貼紙（`drawEar()`）

- 上排：頁碼固定在左上角，接著廠牌，價格靠右。
- 下排：左邊適用帽款，右邊尺寸。帽款放不下時自動縮小並換行，最多三行；帽款很多時尺寸也會縮小。

### 上架貼紙第一張：標價（`drawShelf()`）

- 上方 1/3（32 px）：`smallText()` 產生「頁碼　品名前3字　顏色前3字」，中等字重 500、字距 1 px、段落間 3 個空白，最大 22 px。取前 3 字之前，`dropBrackets()` 會先去掉括號和其中內容，例如「素色(大)」印「素色」；App 畫面和列印紀錄仍是原文。
- 下方 2/3（64 px）：價格，Times New Roman 一般粗細，最大 48 px。
- 格式固定，店員無法修改；要改請改 `smallText()` 與 `drawShelf()`。

### 上架貼紙第二張：QR（`drawQr()`）

- QR 只含 SKU（版本 1、容錯 H，最多 10 個英數字），旁邊是大字 SKU 與標記。
- **不可印型號**，避免客人拿去網路比價；L 30 這類內襯尺寸也不印。
- 標記只有 1～3 個 `■`、`□` 時，由 `drawBlocks()` 直接畫成方塊，不用字型：每格 26 點、框線 4 點（0.5 mm）、間隔 8 點。
  - 兩格是 SF7 帽體：`■■` 大、`■□` 小。
  - 三格是 SO-XP 保麗龍：`■■■` 大、`■■□` 中、`■□□` 小。
  - 這些意思只給內部看，程式不會依型號自動判斷，由「標記」欄決定。
- QR 大小：`QR_DOTS`，4 約 10.5 mm（目前），3 約 8 mm。

### 雨衣、雨鞋套（種類碼 16、17）

- 第一張（`drawRainShelf()`）：頁碼固定左上角，廠牌在它下面；右上方印品名，一行放不下就在詞與詞之間換成兩行（`splitName()`）；下方價格，最大 44 px，比安全帽低約 0.6 mm。品名的「(停產)」不印。
- 第二張（`drawQr()`）：QR 位置和大小同安全帽，旁邊是大字尺寸與顏色。不印 SKU 文字和標記；尺寸和顏色都空白時才印 SKU。
- 不印型號。「一次印很多頂」和「改價」的清單會多顯示尺寸，因為同品名同顏色常有好幾個尺寸。
- 列印紀錄不存廠牌、尺寸和種類碼，`log.html` 的貼紙圖用商品表現在的資料重畫。

### 字型

- Android 沒有內建 Times New Roman，頁面從 Google Fonts 載入外型與寬度相同的 **Tinos** 作為替代；中文使用系統的思源黑體（Noto Sans CJK）。
- 字型載入完成後會重畫預覽（`document.fonts.load(...)`），確保預覽與列印一致。

### 常見版面修改

| 想改 | 改哪裡 |
| :--- | :--- |
| 價格前綴（例如 `NT$`） | `formatPrice()` |
| 標價列印價格大小 | `drawPrice()` 中的 `58` |
| 上架貼紙價格大小 | `drawShelf()` 中 `fitFont(ctx, text, W - 24, 48, …)` 的 `48` |
| 上架貼紙小字內容／字數 | `smallText()`、`first3()` |
| QR 大小 | `stickers.js` 的 `QR_DOTS`（4 或 3） |
| 小字粗細與字距 | `drawShelf()` 中的 `500` 與 `letterSpacing` |
| 貼紙尺寸（例如 12 × 40 mm） | 兩個 `<canvas>` 的 `width`（毫米 × 8）與 `LABEL_LENGTH_PX` |
| 黑白門檻 | `encodeBitmapForP15()` 中的 `gray < 140` |

## 7. 藍牙列印協議（L11）

依據開源逆向工程文件 [thermoprint REVERSE_ENGINEERING.md](https://github.com/tomLadder/thermoprint/blob/main/REVERSE_ENGINEERING.md)。

| 角色 | 主要 UUID | 備援 UUID |
| :--- | :--- | :--- |
| Service | `0000ff00-…` | `49535343-fe7d-…` |
| RX（通知） | `0000ff01-…` | `49535343-1e4d-…` |
| TX（寫入） | `0000ff02-…` | `49535343-8841-…` |
| CX（流控） | `0000ff03-…` | — |

- 每包 95 bytes、間隔 30 ms；credit 流控（初始 4，CX 收到 `[0x01, n]` 補充，1 秒沒補就強制 1）。
- 單張指令：濃度 `1F 70 02 <d>` → 喚醒 15 個 `00` → 啟用 `10 FF F1 02` → 點陣 `1D 76 30 00 wl wh hl hh <data>` → 定位到間隙 `1D 0C` → 結束 `10 FF F1 45`。
- 印完等 RX 回傳首字元 `0xAA`／`'O'`／`'K'` 才印下一張（逾時 4.5 秒照樣繼續）。
- RX `[0xFF, code]` 狀態：`01` 缺紙、`02` 上蓋未關、`03` 過熱、`04` 電量低、`05` 上蓋已關。
- 兩個分頁共用 `runJob()`（列印、記錄、顯示結果）與 `printBitmaps()`（送出點陣）。

## 8. 可安裝 App（PWA）與離線

- `manifest.webmanifest` + `sw.js` + 圖示讓 Chrome 可以安裝；頁面收到 `beforeinstallprompt` 時顯示「安裝」按鈕。
- 離線：App 本身、圖示、Tailwind、Lucide、字型都會快取；「標價列印」可離線列印。商品查詢（script.google.com）一律走網路、不快取。
- 頁面導覽採「網路優先、離線用快取」，所以連網時會拿到最新版。
- 安裝失敗常見原因：LINE／Facebook 內建瀏覽器、非 Chrome 瀏覽器、該裝置已安裝過、舊的主畫面捷徑。

## 9. 本機儲存（localStorage，各裝置獨立）

| 鍵 | 內容 |
| :--- | :--- |
| `p15_price_app_v1` | 標價列印最近 8 筆金額 |
| `p15_active_tab_v1` | 上次停留的分頁 |
| `p15_print_log_queue_v1` | 尚未上傳的列印紀錄。清除瀏覽器資料會一併消失 |
| `p15_reprice_job_v1` | 改價還沒印完的一批，重新開啟 App 可以接著印 |
| `p15_reprice_marks_v1` | 尚未回報的改價處理結果 |
| `p15_ear_job_v1` | 耳邊還沒印完的一批 |
| `p15_sku_list_v1` | 貼上的 SKU 清單，清掉前都會留著 |
| `p15_sku_list_job_v1` | 清單還沒印完的一批 |
| `p15_sku_printed_v1` | 這台裝置 60 天內印過的 SKU 和時間 |
| `p15_device_token`／`p15_device_info` | 用裝置碼啟用後的密鑰、店和裝置名稱。`p15_device_pending` 是啟用途中的暫存 |
| `p15_firebase_v1` | 這台裝置是否使用 Firebase（`?firebase=1`／`0`）。商品資料、常用耳邊清單和 Firebase 登入存在 IndexedDB `p15_products` |
| `sanada_device_token`／`sanada_device_info` | 由店面知識系統寫入，本 App 只讀 |

舊版留下的 `p15_shelf_db_v1`、`p15_shelf_log_v1`、`p15_sheet_conn_v1`、`p15_shelf_fields_v1` 會在啟動時自動清除。

## 10. 疑難排解

| 現象 | 可能原因與處理 |
| :--- | :--- |
| 出現「無法直接啟用網頁藍牙」 | 不是 Chrome、或不是 HTTPS。改用 Chrome 開啟正式網址。 |
| 搜尋不到印表機 | 印表機沒開、被另一台裝置連著、Android 舊版未開定位。`requestDevice` 只篩選名稱以 `P15` 開頭的裝置。 |
| 字倒過來 | 試算表「App設定」的「貼紙旋轉180度」改成「開」，再立即同步。 |
| 重裝紙後第一張錯位 | 先按「走紙」再印。 |
| 印太淡 | 「App設定」的「列印濃度」選「深」；細字在舊感熱紙上較淡，可調高 `drawShelf()` 的字重。 |
| 「裝置尚未啟用」 | 在「商品上架」輸入裝置碼。 |
| 查詢回「這台裝置已停用或重設」 | 在「標籤裝置」取消停用，或重設後輸入新碼。 |
| 查詢失敗、回傳錯誤訊息 | 多半是 Apps Script：存取權沒選「所有人」、沒授權讀取知識系統試算表、工作表名稱不是「商品」、或第一列沒有 SKU 欄。可在瀏覽器直接開 `…/exec?action=ping&deviceToken=x`，應回傳 `device_invalid` 表示部署正常。 |
| 一直顯示「筆列印紀錄還沒上傳」 | 沒有網路、裝置未登記，或 `Code.gs` 還是舊版。貼上新版並重新部署後會自動補傳。 |
| 查得到但少欄位 | 試算表裡跑的是舊版 `Code.gs`；貼上新版並用「管理部署作業 → 新版本」重新部署。 |
| 改了程式但裝置還是舊畫面 | 忘了改 `sw.js` 的 `CACHE_VERSION`，或 GitHub Pages 尚未更新；改版號後重新開啟 App。 |

## 11. 尚未處理

- 安全帽、雨衣和雨鞋套以外的商品還沒有自己的貼紙格式，會用安全帽格式印出。
- 上架時更新試算表位置（存貨區 → 展示區）的功能曾做過，依需求暫時移除，可參考 commit `0e06131`。
- 程式目前在 `claude/project-thread-j22l4g` 分支，尚未建立 `main`。
