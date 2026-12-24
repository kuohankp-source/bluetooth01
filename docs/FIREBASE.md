# 商品查詢改用 Firebase

試算表是母檔，App 從 Firebase（Firestore）讀商品。同步時機：每天清晨 5 點左右一次，以及在「同步狀態」工作表勾選「立即同步」。

```
商品工作表 ──(Firebase.gs：每日／立即同步，只寫有變動的部分)──▶ Firestore label_catalog
                                                                     │ 只限登記過的店內裝置讀取
App：① Firebase ──3 秒沒回應──▶ ② 試算表（Code.gs）──連不上──▶ ③ 裝置裡存的資料（顯示提醒）
```

## 資料

| Firestore 路徑 | 內容 |
| :--- | :--- |
| `label_catalog/meta` | 各包的雜湊、商品筆數、同步時間 |
| `label_catalog/p00`～`p15` | 商品，依 SKU 分成 16 包，每包是一段 JSON |
| `label_devices/{uid}` | 可以讀取的裝置（`uid` = `label-` + token 的 SHA-256） |

- 每次查詢只讀 `meta`，雜湊不同的包才重新下載。權限規則每次會再讀一次 `label_devices`，所以平常一次查詢算 2 次讀取，新裝置第一次約 34 次。同步最多寫 17 份商品文件，加上被停用的裝置。
- 商品不限種類，全部同步。SKU 重複、沒有價格或價格不是正數的商品，只送 SKU 和原因，App 會擋下列印，並列在「同步狀態」。
- 商品一次少掉超過 5% 時停止同步並寄信，要在「同步狀態」勾選「允許這次大量刪除」才會繼續。換成「商品_整合」時可能會遇到。
- 之後的庫存請放在另一個集合，不要寫進 `label_catalog`。

## 第一次設定

1. Firebase 主控台：確認已建立 Firestore 資料庫，並在 Authentication 按過「開始使用」（不需要啟用任何登入方式）。
2. Firestore →「規則」：把 `firestore.rules` 裡 `isLabelDevice()` 和 `match /label_catalog/{doc}` **加進現有規則**，不要整份覆蓋。先檢查兩件事：
   - 現有規則若有 `match /{document=**}` 之類涵蓋全部的允許，商品資料會跟著被讀到，要先縮小範圍。
   - 現有規則若只檢查 `request.auth != null`，標籤機裝置登入後也會符合，要排除 `request.auth.token.labelApp`。
3. Google Cloud 主控台 → IAM 與管理 → 服務帳戶：建立一個專用帳戶，角色選「Cloud Datastore 使用者」，再建立 JSON 金鑰。這個角色能讀寫同專案的所有 Firestore 資料，金鑰請勿外流，也不要放進 repo 或對話。
4. 商品試算表 → 擴充功能 → Apps Script：更新 `Code.gs`，另外新增檔案 `Firebase.gs`，儲存。
5. 重新整理試算表，選單「標籤機 → Firebase 設定」，貼上 JSON 金鑰和專案設定裡的「網路 API 金鑰」，按「儲存並開始同步」。完成後刪除下載的 JSON 檔。
6. Apps Script → 部署 → 管理部署作業 → 編輯 → 新版本 → 部署。必須用和第 5 步相同的 Google 帳號部署，因為金鑰存在該帳號的 UserProperties。
7. 用一台裝置開 `https://kuohankp-source.github.io/bluetooth01/?firebase=1` 試用。畫面上方顯示「商品資料 月/日 時:分」就是從 Firebase 讀取。`?firebase=0` 可以切回試算表。
8. 確認沒問題後，把 `products.js` 的 `FIREBASE_DEFAULT` 改成 `true`，並更新 `sw.js` 的 `CACHE_VERSION`，全部裝置就會切換。

## 修改

| 想改 | 改哪裡 |
| :--- | :--- |
| 來源工作表 | `Code.gs` 的 `PRODUCT_SHEET`，改完要重新部署 |
| 每日同步時間 | `Firebase.gs` 的 `FB_SYNC_HOUR`，改完重做一次「Firebase 設定」 |
| 改由其他系統供應商品 | `products.js` 的 `find()`，App 其他部分只使用它 |
| 其他後端功能改價後立即生效 | 寫完試算表後呼叫 `syncProducts_(false)` |

## 停用裝置

在知識系統停用裝置後，下一次同步（每日或立即）就會停止它讀取 Firebase。該裝置下次連網開啟 App 或查詢時，存在裡面的商品資料也會清除。一直不連網的裝置無法清除。

## 疑難排解

| 現象 | 處理 |
| :--- | :--- |
| 加了 `?firebase=1` 仍顯示「Google 試算表」 | Apps Script 沒有重新部署、部署帳號和設定金鑰的帳號不同、沒有啟用 Authentication，或規則沒有加上 |
| 改了價格 App 還是舊價 | 看「同步狀態」的結果和完成時間，再勾選「立即同步」 |
| 勾選「立即同步」沒有反應 | 觸發器不見了，重做一次「Firebase 設定」 |
