# Gemini Pet · Windows 獨立 Live2D 桌面小夥伴

[English](./README.md) | **繁體中文**

基於 WebGL2 + Physics3 引擎與 50 層高清拆件打造的 **Gemini** 獨立 Windows 桌寵，支援**免填 API Key**（自動讀取本機 Firefox 已登入的 Gemini 狀態）、**四語介面與人設切換**（繁體中文、简体中文、English、日本語）、**摸頭／分區點擊互動**、**AI 對話表情與口型同步**、**自主視線與閒置日常動作**、**開機自動啟動**，以及**本機 AI Coding Agent 狀態連動**。

https://github.com/user-attachments/assets/e6ca2803-23d5-4e98-8883-fbcdd7315771

---

## 快速下載與開始使用

前往 **[GitHub Releases（最新版本）](https://github.com/gfung123/gemini-desktop-pet/releases/latest)** 下載：

1. 下載並執行 **`Gemini-Pet-Setup-1.3.0.exe`** 安裝（或下載免安裝版 **`Gemini-Pet-1.3.0-win.zip`**，解壓後直接執行 `Gemini Pet.exe`）。
   - > **Windows SmartScreen 提示**：因未購買付費程式碼簽章憑證，首次執行若跳出「Windows 已保護您的電腦」，請點選「**其他資訊 → 仍要執行**」。
2. 雙擊桌面上的 **Gemini**（或點角色右側紫色按鈕）即可展開對話視窗。
3. 確認電腦上的 **Firefox 瀏覽器**已登入 <https://gemini.google.com>（若未登入，對話視窗會顯示引導卡片，登入後點「**重新偵測**」即可免費開始聊天）。
   - 即使尚未登入 Firefox，桌寵本身的游標追視、摸頭、點擊反應、閒置日常動作與滑鼠穿透功能皆可正常運作。

---

## 多國語言支援

Gemini Pet 內建 **繁體中文**、**简体中文**、**English**、**日本語** 四種語言：

- 全新安裝啟動時會自動依 Windows 系統語系選擇對應語言。
- 可隨時在「**設定 → 介面與對話語言**」或「**系統匣／右鍵選單 → 語言 / Language**」即時切換。
- 切換語言會同步更新介面文字、右鍵與系統匣選單、摸頭與點擊台詞、外部 AI Agent 連動氣泡、語音朗讀偏好與預設角色人設提示詞（若曾自訂人設則會完整保留）。

---

## 互動操作指南

| 操作 | 效果 |
| :--- | :--- |
| **頭頂／貓耳按住左右來回滑動** | 觸發連續**摸頭模式**（瞇眼微笑、臉紅、貓耳發光、飄愛心與撒嬌氣泡；橫掃貓耳縫隙或大幅左右滑動也不會誤拖動視窗） |
| **單擊頭頂 / 臉頰 / 身體** | 觸發不同分區的表情、物理彈跳與語氣氣泡 |
| **雙擊角色**（或點右側紫色對話鈕） | 開啟／收合跟隨式 **Gemini 對話與設定視窗** |
| **拖曳身體或向下拖曳** | 自由移動桌寵位置（對話視窗會自動跟著停靠並避開螢幕邊界） |
| **滑鼠滾輪** / **右下角拖曳柄** | 等比例縮放桌寵大小 |
| **`Ctrl + 左鍵`** | 快速鎖定／解鎖**滑鼠穿透**，工作或打遊戲完全不擋滑鼠 |
| **右鍵角色** / **系統匣圖示** | 切換語言、開關語音朗讀、切換視線模式與閒置動作、勾選「**開機自動啟動**」、重新偵測 Firefox 登入、重置位置或結束程式 |

---

## 外部 AI Agent 狀態連動（懶人包）

Gemini Pet 內建零依賴同步工具包（`integrations/`），原生支援 **OpenCode、Claude Code、OpenAI Codex、Google Antigravity** 以及自訂腳本。AI 思考、執行工具、報錯或完成任務時會自動同步表情、姿勢微動、來源標籤與對應語言的狀態氣泡，並支援逾時自動恢復 `idle`（預設 90 秒）。

<img width="470" height="655" alt="設定與外部 Agent 連動介面" src="https://github.com/user-attachments/assets/7aeb83a7-671c-4de2-b1ce-fb8ddf69cd3f" />

### 最快上手方式（2 步驟）
1. 雙擊桌寵開啟視窗 → 點右上角齒輪「**設定**」→ 找到「**外部 AI Agent 狀態連動**」，可先按「聆聽／思考／工作／報錯」按鈕即時測試，並切換你的軟體分頁直接**一鍵複製安裝指令**或開啟內建整合包資料夾。
2. 或在 PowerShell 執行內建一鍵安裝器（僅合併新增項目並自動備份原檔，支援 `--dry-run` 與 `--uninstall`）：

```powershell
# 安裝全部四套，或指定 opencode / claude / codex / antigravity
node "integrations\install-agent-sync.mjs" --target all
```

### 手動 HTTP / CLI 呼叫
```powershell
# PowerShell
Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:18995/api/agent/state' -ContentType 'application/json' -Body '{"source":"MyAgent","state":"working","expression":"focused","bubbleText":"正在編譯專案…"}'

# 內建 CLI
node "integrations\gemini-pet-sync.mjs" --source "Codex" --state working --text "正在執行測試…"
```

支援的 `state`：`idle`、`listening`、`thinking`、`speaking`、`working`、`error`。  
各軟體詳細設定步驟、Hooks／MCP 掛載方式與排錯請見 **[外部 AI Agent 狀態連動完整指南 (`docs/AGENT_SYNC_GUIDE.zh-TW.md`)](./docs/AGENT_SYNC_GUIDE.zh-TW.md)**。

---

## 本機開發與重新打包

```powershell
npm install
npm test
sidecar\.venv\Scripts\pytest.exe sidecar/tests/test_sidecar.py -v
npm run dist:win
```

打包產物位於 `release/`：
- `Gemini-Pet-Setup-1.3.0.exe`（Windows 安裝檔）
- `Gemini-Pet-1.3.0-win.zip`（免安裝便攜版）

---

## 致謝與雙軌授權

本專案採 **角色美術資產 ＋ 程式碼雙軌授權**：

- **角色設定來源**：Gemini 角色原始設定出自 **[ZipZipPipe](https://space.bilibili.com/4168597)**（Bilibili 主頁：<https://space.bilibili.com/4168597>），特此致謝。
- **Gemini 角色立繪、50 層拆件、動作拆件、頭像與圖示**：採用 **[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)**（姓名標示－非商業性－相同方式分享），詳見 [`ASSETS_LICENSE.md`](./ASSETS_LICENSE.md) 與 [`public/characters/gemini/LICENSE.md`](./public/characters/gemini/LICENSE.md)。
- **程式碼（`src/`、`electron/`、`sidecar/`、`scripts/`、`locales/`）**：沿用上游 **[GNU AGPL-3.0](./LICENSE)**。
- **上游致謝**：WebGL2 2.5D 渲染引擎、Physics3 物理與 Win32 透明桌寵架構衍生自 **[Misakago/langcore-live2d-studio](https://github.com/Misakago/langcore-live2d-studio)**（GNU AGPL-3.0）；對話橋接採用 **[HanaokaYuzu/Gemini-API](https://github.com/HanaokaYuzu/Gemini-API)**。
