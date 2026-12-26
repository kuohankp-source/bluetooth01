# 安裝檔（APK）維護說明

## 做法

APK 是一個 Android 外殼（`android/`），畫面直接載入 `https://kuohankp-source.github.io/bluetooth01/`。
Android WebView 沒有網頁藍牙，所以外殼用原生藍牙補上 `navigator.bluetooth`，`index.html` 不用為 APK 另外寫一份。

- 改畫面、貼紙版面、查詢：照舊改網頁，合併後所有裝置重新打開 App 就會更新，不用重裝。
- 改藍牙、權限、圖示、App 名稱：要重新產生 APK，並到每台裝置安裝。
- 網頁來源（網域）和 App ID `io.github.kuohankp.p15label` 都不能改，否則裝置綁定會遺失。

| 檔案 | 用途 |
| --- | --- |
| `android/app/src/main/assets/web-bluetooth.js` | 在網頁裡補上 `navigator.bluetooth`，只做 App 用到的部分 |
| `PrinterBridge.java` | 接收網頁的藍牙要求、檢查權限和藍牙開關 |
| `PrinterChooser.java` | 搜尋並選擇標籤機 |
| `GattLink.java` | 藍牙連線、排隊傳送、連線失敗重試 |
| `MainActivity.java` | 顯示網頁、鏡頭權限、沒網路時的畫面 |
| `android/app/src/trial/web/trial.js` | 測試版的假商品，不連後端 |

只有上面那個網址的頁面可以使用標籤機和鏡頭。

## 兩種版本

- `store`：正式版，載入線上網頁。
- `trial`：測試版，網頁包在 APK 裡，商品是假資料，也不寫列印紀錄。

兩者的 App ID 和簽章相同，正式版可以直接蓋過測試版。

## 產生 APK

需要 JDK 17 以上、Gradle 8.13 以上、Android SDK（platform 36、build-tools 36）。

1. `versionCode`（`android/app/build.gradle`）每次發布都要加 1，否則不能更新。
2. 在 `android/` 執行：

```
gradle assembleStoreRelease -PsigningFile=/路徑/signing.properties
gradle assembleTrialRelease -PsigningFile=/路徑/signing.properties -PwebDir=/網頁資料夾
```

產出在 `android/app/build/outputs/apk/`。

## 簽章金鑰

`p15-label.p12` 和 `signing.properties`（裡面有密碼）**絕對不能放進這個公開 repo**，`android/.gitignore` 已經擋掉這兩種檔案。
兩個檔案要放在同一個資料夾。金鑰遺失時，舊 App 無法更新，每台裝置都要解除安裝、重裝，並重新輸入裝置碼。
