# Gemini Pet · Windows 獨立 Live2D 桌面小夥伴

基於 WebGL2 + Physics3 引擎與 50 層高清拆件打造的 **Gemini** 獨立桌寵，支援**免填 API Key**（自動讀取本機 Firefox 已登入的 Gemini 狀態）、**摸頭／分區點擊互動**、**AI 對話表情與口型同步**、**開機自動啟動**，以及**本機 AI Coding Agent 狀態連動**。

---

## 快速開始（發給朋友使用）

1. 下載並執行 **`Gemini-Pet-Setup-1.0.0.exe`** 安裝（或解壓縮免安裝版 `Gemini-Pet-1.0.0-win.zip` 執行 `Gemini Pet.exe`）。
   - > **Windows SmartScreen 提示**：因未購買付費程式碼簽章憑證，首次執行若跳出「Windows 已保護您的電腦」，請點選「**其他資訊 → 仍要執行**」。
2. 雙擊桌面上的 **Gemini** 即可展開對話視窗。
3. 確認電腦上的 **Firefox 瀏覽器**已登入 [https://gemini.google.com](https://gemini.google.com)（若未登入，對話視窗會顯示引導卡片，登入後點「**重新偵測**」即可免費開始聊天）。
   - 即使尚未登入 Firefox，桌寵本身的游標追視、摸頭、點擊反應與滑鼠穿透功能皆可正常運作。

---

## 互動操作指南

| 操作 | 效果 |
| :--- | :--- |
| **頭頂／貓耳按住左右來回滑動** | 觸發連續**摸頭模式**（瞇眼微笑、臉紅、貓耳發光、飄愛心與撒嬌氣泡，不會誤拖動視窗） |
| **單擊頭頂 / 臉頰 / 身體** | 觸發不同分區的表情、物理彈跳與語氣氣泡 |
| **雙擊角色**（或點右側紫色對話鈕） | 開啟／收合跟隨式 **Gemini 對話與設定視窗** |
| **拖曳身體或向下拖曳** | 自由移動桌寵位置（對話視窗會自動跟著停靠並避開螢幕邊界） |
| **滑鼠滾輪** / **右下角拖曳柄** | 等比例縮放桌寵大小 |
| **`Ctrl + 左鍵`** | 快速鎖定／解鎖**滑鼠穿透**，工作或打遊戲完全不擋滑鼠 |
| **右鍵角色** / **系統匣圖示** | 開關語音朗讀、勾選「**開機自動啟動**」、重新偵測 Firefox 登入、重置位置或結束程式 |

---

## 外部 AI Agent 狀態連動（選用）

Gemini Pet 啟動後會在本機 `127.0.0.1:18995`（若被佔用則自動改用空閒埠，可在設定頁一鍵複製）提供本機狀態介面，方便讓 OpenCode / Claude Code / 自訂腳本同步 AI 工作狀態：

```bash
curl -X POST http://127.0.0.1:18995/api/agent/state \
  -H "Content-Type: application/json" \
  -d '{"state":"working","expression":"focused","bubbleText":"正在編譯專案…"}'
```

支援的 `state`：`idle`、`listening`、`thinking`、`speaking`、`working`、`error`。

---

## 本機開發與重新打包

```powershell
npm install
npm test
sidecar\.venv\Scripts\pytest.exe sidecar/tests/test_sidecar.py -v
npm run dist:win
```

打包產物位於 `release/`：
- `Gemini-Pet-Setup-1.0.0.exe`（Windows 安裝檔）
- `Gemini-Pet-1.0.0-win.zip`（免安裝便攜版）

## 授權

Gemini 角色立繪與 50 層拆件資產採用 **CC BY-NC-ND 4.0**（詳見 `public/characters/gemini/LICENSE.md`）。
