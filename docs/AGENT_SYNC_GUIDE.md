# Gemini Pet 外部 AI Agent 狀態連動完整指南（懶人包）

讓 **OpenCode、Claude Code、OpenAI Codex、Google Antigravity** 以及自訂腳本即時連動桌面上的 **Gemini Pet**——當 AI 開始思考、讀寫檔案、跑終端機指令、報錯或完成任務時，Gemini 會同步切換表情、姿勢微動與狀態氣泡。

> **零風險與本機安全**：所有連動皆僅透過本機回環位址 `127.0.0.1` 通訊，不會連網或上傳程式碼；若 Gemini Pet 未啟動，同步腳本會在數百毫秒內靜默結束，絕不阻塞你的 AI 工具。

---

## 事前準備（30 秒）

1. 啟動 **Gemini Pet**（預設監聽 `http://127.0.0.1:18995`，若埠號被佔用會自動改用空閒埠；可雙擊桌寵 → 右上角齒輪「設定」→ 確認實際端點）。
2. 確認本機已安裝 **Node.js 18+**（在 PowerShell 輸入 `node -v` 檢查）。
3. 取得內建整合包路徑 `<INTEGRATIONS_DIR>`：
   - **安裝版 / 免安裝版**：在桌寵設定頁點選「外部 AI Agent 狀態連動」旁的 **資料夾圖示**（預設為 `<安裝目錄>\resources\integrations`）。
   - **原始碼開發版**：專案內的 `gemini-desktop-pet\integrations`。

---

## 一鍵懶人包（推薦）

開啟 PowerShell，執行內建的零依賴安裝腳本 `install-agent-sync.mjs`。腳本只會合併新增 Gemini Pet 相關項目，**完整保留你原有的設定**，並自動建立 `*.gemini-pet.bak` 備份檔：

```powershell
# 一次安裝全部四套（OpenCode + Claude Code + Codex + Antigravity）
node "<INTEGRATIONS_DIR>\install-agent-sync.mjs" --target all

# 或只安裝你使用的軟體（可用逗號多選）
node "<INTEGRATIONS_DIR>\install-agent-sync.mjs" --target opencode
node "<INTEGRATIONS_DIR>\install-agent-sync.mjs" --target claude
node "<INTEGRATIONS_DIR>\install-agent-sync.mjs" --target codex
node "<INTEGRATIONS_DIR>\install-agent-sync.mjs" --target antigravity
node "<INTEGRATIONS_DIR>\install-agent-sync.mjs" --target opencode,codex,antigravity
```

### 常用參數

| 參數 | 用途 |
| :--- | :--- |
| `--dry-run` | 僅預覽會異動哪些檔案，不實際寫入 |
| `--url http://127.0.0.1:<埠號>` | 若 Gemini Pet 使用非預設埠號時指定 |
| `--uninstall` | 乾淨移除 Gemini Pet 連動設定，不影響其他設定 |

### 驗證連線是否成功

```powershell
# 檢查桌寵 API 狀態
node "<INTEGRATIONS_DIR>\gemini-pet-sync.mjs" --probe

# 手動送一則測試狀態給桌寵
node "<INTEGRATIONS_DIR>\gemini-pet-sync.mjs" --source "測試" --state working --text "連線成功，開工中！"
```

---

## 各軟體詳細設定步驟（手動設定對照）

### 1. OpenCode（支援 V2 與 V1）

提供兩種可並存的整合方式：
- **自動生命週期外掛（推薦）**：自動監聽提問、工具執行、完成與錯誤事件，免消耗額外工具呼叫。
- **MCP Server（選用）**：讓 AI 能主動呼叫 `pet_set_state`、`pet_perform` 自訂台詞與表情。

#### 步驟
1. **一鍵安裝**：
   ```powershell
   node "<INTEGRATIONS_DIR>\install-agent-sync.mjs" --target opencode
   ```
2. **或手動設定**：
   - 複製 `integrations/opencode/gemini-pet-sync.js` 到 `%USERPROFILE%\.config\opencode\plugins\gemini-pet-sync\index.js`。
   - 編輯 `%USERPROFILE%\.config\opencode\opencode.json`（或 `opencode.jsonc`），合併以下欄位（範本見 `integrations/opencode/opencode.example.jsonc`）：
   ```jsonc
   {
     "$schema": "https://opencode.ai/config.json",
     "plugins": [
       "<INTEGRATIONS_DIR_POSIX>/opencode/gemini-pet-sync.js"
     ],
     "mcp": {
       "servers": {
         "gemini-pet": {
           "type": "local",
           "protocol": "legacy",
           "command": ["node", "<INTEGRATIONS_DIR_POSIX>/gemini-pet-mcp.mjs"],
           "environment": {
             "GEMINI_PET_URL": "http://127.0.0.1:18995",
             "GEMINI_PET_SOURCE": "OpenCode"
           }
         }
       }
     }
   }
   ```
3. OpenCode 存檔後會自動熱重載（若需立即重載可在對話輸入 `/reload`），不需重啟程式。

---

### 2. Claude Code

透過 Claude Code 的原生生命週期 Hooks，即時同步會話啟動、提問思考、工具執行、工具失敗與回合完成。

#### 步驟
1. **一鍵安裝**：
   ```powershell
   node "<INTEGRATIONS_DIR>\install-agent-sync.mjs" --target claude
   ```
2. **或手動設定**：
   - 開啟 `%USERPROFILE%\.claude\settings.json`，參考 `integrations/claude-code/settings.hooks.example.json` 合併 `hooks` 區塊：
   ```json
   {
     "hooks": {
       "SessionStart": [
         { "hooks": [{ "type": "command", "command": "node \"<INTEGRATIONS_DIR_POSIX>/gemini-pet-sync.mjs\" --hook claude" }] }
       ],
       "UserPromptSubmit": [
         { "hooks": [{ "type": "command", "command": "node \"<INTEGRATIONS_DIR_POSIX>/gemini-pet-sync.mjs\" --hook claude" }] }
       ],
       "PreToolUse": [
         { "matcher": "*", "hooks": [{ "type": "command", "command": "node \"<INTEGRATIONS_DIR_POSIX>/gemini-pet-sync.mjs\" --hook claude" }] }
       ],
       "PostToolUse": [
         { "matcher": "*", "hooks": [{ "type": "command", "command": "node \"<INTEGRATIONS_DIR_POSIX>/gemini-pet-sync.mjs\" --hook claude" }] }
       ],
       "PostToolUseFailure": [
         { "matcher": "*", "hooks": [{ "type": "command", "command": "node \"<INTEGRATIONS_DIR_POSIX>/gemini-pet-sync.mjs\" --hook claude" }] }
       ],
       "Stop": [
         { "hooks": [{ "type": "command", "command": "node \"<INTEGRATIONS_DIR_POSIX>/gemini-pet-sync.mjs\" --hook claude" }] }
       ]
     }
   }
   ```
3. （選用）若想讓 Claude 主動操控表情，額外執行：
   ```powershell
   claude mcp add gemini-pet -- node "<INTEGRATIONS_DIR>\gemini-pet-mcp.mjs"
   ```
4. 回到 Claude Code 輸入 `/hooks` 即可看到已載入的同步 Hook。

---

### 3. OpenAI Codex（Codex CLI）

完整支援三層連動：**即時生命週期 Hooks**（`~/.codex/hooks.json`）、**回合完成通知**（`notify`），以及 **MCP Server**（`[mcp_servers.gemini_pet]`）。

#### 步驟
1. **一鍵安裝**：
   ```powershell
   node "<INTEGRATIONS_DIR>\install-agent-sync.mjs" --target codex
   ```
2. **或手動設定**：
   - 在 `%USERPROFILE%\.codex\config.toml` 加入（範本見 `integrations/codex/config.example.toml`）：
     ```toml
     [features]
     hooks = true

     notify = ["node", "<INTEGRATIONS_DIR_POSIX>/gemini-pet-sync.mjs", "--hook", "codex-notify"]

     [mcp_servers.gemini_pet]
     command = "node"
     args = ["<INTEGRATIONS_DIR_POSIX>/gemini-pet-mcp.mjs"]
     env = { GEMINI_PET_URL = "http://127.0.0.1:18995", GEMINI_PET_SOURCE = "Codex" }
     ```
   - 建立或合併 `%USERPROFILE%\.codex\hooks.json`（範本見 `integrations/codex/hooks.example.json`），使用 `"async": true` 在背景非同步通知桌寵，完全不拖慢 Codex 回應速度。
3. 重新開啟 Codex CLI 即可生效。

> **提示**：若你只想要最簡完成提醒、不想開 `[features] hooks = true`，只保留 `notify = [...]` 與 `[mcp_servers.gemini_pet]` 同樣能運作。

---

### 4. Google Antigravity（IDE / App / CLI）

支援 Antigravity 的全域 **Hooks**（`~/.gemini/config/hooks.json`）與 **MCP Server**（`~/.gemini/config/mcp_config.json`）。

#### 步驟
1. **一鍵安裝**：
   ```powershell
   node "<INTEGRATIONS_DIR>\install-agent-sync.mjs" --target antigravity
   ```
2. **或手動設定 Hooks（自動同步思考、工具執行、報錯與完成）**：
   - 開啟 `%USERPROFILE%\.gemini\config\hooks.json`（單一專案可用 `.agents/hooks.json`），參考 `integrations/antigravity/hooks.example.json`：
     ```json
     {
       "gemini-pet-sync": {
         "enabled": true,
         "SessionStart": [
           { "type": "command", "command": "node \"<INTEGRATIONS_DIR_POSIX>/gemini-pet-sync.mjs\" --hook antigravity", "timeout": 5 }
         ],
         "PreInvocation": [
           { "type": "command", "command": "node \"<INTEGRATIONS_DIR_POSIX>/gemini-pet-sync.mjs\" --hook antigravity", "timeout": 5 }
         ],
         "PreToolUse": [
           {
             "matcher": "*",
             "hooks": [
               { "type": "command", "command": "node \"<INTEGRATIONS_DIR_POSIX>/gemini-pet-sync.mjs\" --hook antigravity", "timeout": 5 }
             ]
           }
         ],
         "PostToolUse": [
           {
             "matcher": "*",
             "hooks": [
               { "type": "command", "command": "node \"<INTEGRATIONS_DIR_POSIX>/gemini-pet-sync.mjs\" --hook antigravity", "timeout": 5 }
             ]
           }
         ],
         "Stop": [
           { "type": "command", "command": "node \"<INTEGRATIONS_DIR_POSIX>/gemini-pet-sync.mjs\" --hook antigravity", "timeout": 5 }
         ]
       }
     }
     ```
   - > **注意格式差異**：Antigravity 的 `PreToolUse` / `PostToolUse` 需要 `{ matcher, hooks: [...] }` 巢狀結構，而 `SessionStart` / `PreInvocation` / `Stop` 則是扁平的 `{ type, command }` 陣列；腳本也會對 `PreToolUse` 輸出 `{"decision":"allow"}`、對 `Stop` 輸出 `{"decision":"stop"}`，避免誤攔截或造成無限循環。
3. **或手動設定 MCP Server**：
   - 在 Antigravity IDE 點選右側 Agent 面板頂部 `...` → **MCP Servers** → **Manage MCP Servers** → **View raw config**（即 `%USERPROFILE%\.gemini\config\mcp_config.json`），合併 `integrations/antigravity/mcp_config.example.json`：
     ```json
     {
       "mcpServers": {
         "gemini-pet": {
           "command": "node",
           "args": ["<INTEGRATIONS_DIR_POSIX>/gemini-pet-mcp.mjs"],
           "env": {
             "GEMINI_PET_URL": "http://127.0.0.1:18995",
             "GEMINI_PET_SOURCE": "Antigravity"
           }
         }
       }
     }
     ```
4. 在 Antigravity CLI 可輸入 `/hooks` 與 `/mcp` 檢查載入狀態。

---

## MCP 工具與 HTTP API 規格參考

### MCP 工具清單（`integrations/gemini-pet-mcp.mjs`）

| 工具名稱 | 說明 |
| :--- | :--- |
| `pet_get_status` | 查詢桌寵目前狀態、表情、來源工具與可用列表 |
| `pet_set_state` | 設定 `state`、`expression`、`bubbleText`、`source`、`ttlSec` |
| `pet_perform` | 播放帶語音口型（`speech.text`）與表情的短演出 |
| `pet_reset` | 立即中斷演出並恢復 `idle` 待命狀態 |

### 本機 HTTP API（`http://127.0.0.1:18995`）

#### `POST /api/agent/state`
```json
{
  "source": "Codex",
  "state": "working",
  "expression": "focused",
  "bubbleText": "正在跑單元測試…",
  "ttlSec": 90
}
```
- `state`：`idle` | `listening` | `thinking` | `speaking` | `working` | `error`
- `expression`（選填，省略時自動依 `state` 套用預設表情）：`default` | `happy` | `focused` | `amused` | `sleepy` | `shy` | `surprised` | `smug`
- `source`（選填）：顯示在氣泡與底部狀態膠囊的來源標籤
- `ttlSec`（選填，預設 `90` 秒）：超過此時間未收到新更新時自動恢復 `idle`，避免 AI 中途異常結束導致角色卡在工作狀態
- `clearBubble`（選填 boolean）：強制清除目前氣泡

#### `GET /api/agent/status`
回傳連線中的桌寵客戶端、目前 `state` / `expression` / `source` / `bubbleText` 與支援的狀態／表情清單。

#### `POST /api/agent/interrupt`
傳入 `{"resetState": true}` 可立即中止演出並重置為 `idle`。

---

## 常見問題排查

- **桌寵沒有反應？**
  1. 先打開桌寵設定頁，點選「測試：思考 / 工作」按鈕確認本機介面正常。
  2. 若埠號不是 `18995`（例如被其他程式佔用），請帶入 `--url http://127.0.0.1:<實際埠號>` 重新執行安裝腳本，或設定環境變數 `GEMINI_PET_URL`。
- **Windows 路徑含空白或中文怎麼辦？**
  - 一鍵安裝腳本會自動轉換為正斜線（`/`）並加上雙引號，避免 JSON/TOML 跳脫錯誤。
- **想完整移除設定？**
  - 執行 `node "<INTEGRATIONS_DIR>\install-agent-sync.mjs" --target all --uninstall`，即可移除所有寫入的設定並保留你原本的其他項目。
