# Gemini Pet · Windows 獨立 Live2D 桌面小夥伴

基於 WebGL2 + Physics3 引擎與 50 層高清拆件打造的 **Gemini** 獨立 Windows 桌寵，支援**免填 API Key**（自動讀取本機 Firefox 已登入的 Gemini 狀態）、**摸頭／分區點擊互動**、**AI 對話表情與口型同步**、**開機自動啟動**，以及**本機 AI Coding Agent 狀態連動**。

https://github.com/user-attachments/assets/b71de59b-fc11-4049-9d88-16c4e4dd1d84

---

## 快速下載與開始使用

前往 **[GitHub Releases（最新版本）](https://github.com/gfung612/gemini-desktop-pet/releases/latest)** 下載：

1. 下載並執行 **`Gemini-Pet-Setup-1.0.0.exe`** 安裝（或下載免安裝版 **`Gemini-Pet-1.0.0-win.zip`**，解壓後直接執行 `Gemini Pet.exe`）。
   - > **Windows SmartScreen 提示**：因未購買付費程式碼簽章憑證，首次執行若跳出「Windows 已保護您的電腦」，請點選「**其他資訊 → 仍要執行**」。
2. 雙擊桌面上的 **Gemini**（或點角色右側紫色按鈕）即可展開對話視窗。
3. 確認電腦上的 **Firefox 瀏覽器**已登入 <https://gemini.google.com>（若未登入，對話視窗會顯示引導卡片，登入後點「**重新偵測**」即可免費開始聊天）。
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

**PowerShell：**
```powershell
Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:18995/api/agent/state' -ContentType 'application/json' -Body '{"state":"working","expression":"focused","bubbleText":"正在編譯專案…"}'
```

**Bash / curl：**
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

---

## 致謝與雙軌授權

本專案採 **角色美術資產 ＋ 程式碼雙軌授權**：

- **角色設定來源**：Gemini 角色原始設定出自 **[ZipZipPipe](https://space.bilibili.com/4168597)**（Bilibili 主頁：<https://space.bilibili.com/4168597>），特此致謝。
- **Gemini 角色立繪、50 層拆件、頭像與圖示**：採用 **[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)**（姓名標示－非商業性－相同方式分享），詳見 [`ASSETS_LICENSE.md`](./ASSETS_LICENSE.md) 與 [`public/characters/gemini/LICENSE.md`](./public/characters/gemini/LICENSE.md)。
- **程式碼（`src/`、`electron/`、`sidecar/`、`scripts/`）**：沿用上游 **[GNU AGPL-3.0](./LICENSE)**。
- **上游致謝**：WebGL2 2.5D 渲染引擎、Physics3 物理與 Win32 透明桌寵架構衍生自 **[Misakago/langcore-live2d-studio](https://github.com/Misakago/langcore-live2d-studio)**（GNU AGPL-3.0）；對話橋接採用 **[HanaokaYuzu/Gemini-API](https://github.com/HanaokaYuzu/Gemini-API)**。
