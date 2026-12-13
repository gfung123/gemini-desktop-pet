export type AgentGuideId = 'opencode' | 'claude' | 'codex' | 'antigravity' | 'http';

export interface AgentGuideEntry {
  id: AgentGuideId;
  label: string;
  badge: string;
  summary: string;
  configPath: string;
  steps: string[];
  quickInstallCmd: string | null;
  snippetTitle: string;
  snippet: string;
  note?: string;
}

function normalizePosix(dir: string): string {
  return dir.replace(/\\/g, '/').replace(/\/+$/, '');
}

export function buildAgentGuides(serverOrigin: string, integrationsDir?: string): AgentGuideEntry[] {
  const origin = (serverOrigin || 'http://127.0.0.1:18995').replace(/\/+$/, '');
  const baseDir = normalizePosix(integrationsDir || 'C:/Program Files/Gemini Pet/resources/integrations');
  const installerPath = `${baseDir}/install-agent-sync.mjs`;
  const syncPath = `${baseDir}/gemini-pet-sync.mjs`;
  const mcpPath = `${baseDir}/gemini-pet-mcp.mjs`;
  const urlArg = origin !== 'http://127.0.0.1:18995' ? ` --url ${origin}` : '';

  return [
    {
      id: 'opencode',
      label: 'OpenCode',
      badge: '自動外掛 + MCP',
      summary: '自動同步思考、執行工具、報錯與完成狀態（相容 V2 與 V1），並可選掛載 MCP。',
      configPath: '~/.config/opencode/opencode.json(c)',
      steps: [
        '確認本機已安裝 Node.js 18+，且 Gemini Pet 正在執行。',
        '複製下方「一鍵安裝指令」貼到終端機執行（會自動備份原設定並寫入外掛與 MCP）。',
        'OpenCode 會自動熱重載設定（若未生效可在對話輸入 /reload），即可看到桌寵同步反應。',
      ],
      quickInstallCmd: `node "${installerPath}" --target opencode${urlArg}`,
      snippetTitle: '手動設定片段（opencode.jsonc）',
      snippet: JSON.stringify(
        {
          plugins: [`${baseDir}/opencode/gemini-pet-sync.js`],
          mcp: {
            servers: {
              'gemini-pet': {
                type: 'local',
                protocol: 'legacy',
                command: ['node', mcpPath],
                environment: {
                  GEMINI_PET_URL: origin,
                  GEMINI_PET_SOURCE: 'OpenCode',
                },
              },
            },
          },
        },
        null,
        2
      ),
      note: '外掛會監聽 prompt / tool.execute / session.execution 生命週期，無需手動呼叫工具即可自動反應。',
    },
    {
      id: 'claude',
      label: 'Claude Code',
      badge: '生命週期 Hooks',
      summary: '透過 ~/.claude/settings.json 的 Hooks 即時連動提問、工具執行、失敗與完成狀態。',
      configPath: '~/.claude/settings.json',
      steps: [
        '複製下方「一鍵安裝指令」在 PowerShell 執行（自動合併 hooks 並備份原檔）。',
        '或點「打開整合包資料夾」，參考 claude-code/settings.hooks.example.json 手動貼入。',
        '回到 Claude Code 執行 /hooks 確認已載入，下次提問時 Gemini 就會同步思考與工作。',
      ],
      quickInstallCmd: `node "${installerPath}" --target claude${urlArg}`,
      snippetTitle: '手動設定片段（~/.claude/settings.json）',
      snippet: JSON.stringify(
        {
          hooks: {
            UserPromptSubmit: [
              { hooks: [{ type: 'command', command: `node "${syncPath}" --hook claude${urlArg}` }] },
            ],
            PreToolUse: [
              { matcher: '*', hooks: [{ type: 'command', command: `node "${syncPath}" --hook claude${urlArg}` }] },
            ],
            Stop: [
              { hooks: [{ type: 'command', command: `node "${syncPath}" --hook claude${urlArg}` }] },
            ],
          },
        },
        null,
        2
      ),
      note: '可額外加上 CLI MCP：`claude mcp add gemini-pet -- node "...gemini-pet-mcp.mjs"`。',
    },
    {
      id: 'codex',
      label: 'Codex',
      badge: 'Hooks + Notify + MCP',
      summary: '同時設定 Codex CLI 的 hooks.json、回合完成 notify 與 MCP Server，完整同步全流程。',
      configPath: '~/.codex/config.toml 與 ~/.codex/hooks.json',
      steps: [
        '複製下方「一鍵安裝指令」在 PowerShell 執行，自動寫入 hooks.json 並在 config.toml 附加設定區塊。',
        '重新開啟 Codex CLI（或在工作階段確認 [features] hooks = true 已啟用）。',
        '提問或執行工具時會即時切換為思考／工作狀態，回合結束自動切回開心完成氣泡。',
      ],
      quickInstallCmd: `node "${installerPath}" --target codex${urlArg}`,
      snippetTitle: '手動設定片段（~/.codex/config.toml）',
      snippet: [
        '[features]',
        'hooks = true',
        '',
        `notify = ["node", ${JSON.stringify(syncPath)}, "--hook", "codex-notify"${origin !== 'http://127.0.0.1:18995' ? `, "--url", ${JSON.stringify(origin)}` : ''}]`,
        '',
        '[mcp_servers.gemini_pet]',
        'command = "node"',
        `args = [${JSON.stringify(mcpPath)}]`,
        `env = { GEMINI_PET_URL = ${JSON.stringify(origin)}, GEMINI_PET_SOURCE = "Codex" }`,
      ].join('\n'),
      note: '完整即時工具事件由 ~/.codex/hooks.json 驅動；一鍵安裝指令會自動幫你建立。',
    },
    {
      id: 'antigravity',
      label: 'Antigravity',
      badge: 'Hooks + MCP',
      summary: '支援 Google Antigravity IDE / App / CLI，自動掛載 hooks.json 與 mcp_config.json。',
      configPath: '~/.gemini/config/hooks.json 與 mcp_config.json',
      steps: [
        '複製下方「一鍵安裝指令」在 PowerShell 執行（自動寫入 ~/.gemini/config/ 下的 hooks 與 MCP）。',
        '若使用 Antigravity IDE，亦可在側邊欄 … → MCP Servers → Manage → View raw config 檢視。',
        '開始對話或呼叫工具時，腳本會自動回傳標準 allow/stop JSON，絕不阻擋 Agent 執行。',
      ],
      quickInstallCmd: `node "${installerPath}" --target antigravity${urlArg}`,
      snippetTitle: '手動設定片段（~/.gemini/config/mcp_config.json）',
      snippet: JSON.stringify(
        {
          mcpServers: {
            'gemini-pet': {
              command: 'node',
              args: [mcpPath],
              env: {
                GEMINI_PET_URL: origin,
                GEMINI_PET_SOURCE: 'Antigravity',
              },
            },
          },
        },
        null,
        2
      ),
      note: 'Antigravity 的 PreInvocation / Stop 與 PreToolUse / PostToolUse 格式不同，已由一鍵安裝器自動處理。',
    },
    {
      id: 'http',
      label: '通用腳本 / API',
      badge: 'HTTP / PowerShell',
      summary: '任何自訂腳本、CI 或其他 AI 工具都能透過單一本機 POST 請求即時控制桌寵。',
      configPath: `${origin}/api/agent/state`,
      steps: [
        '發送 JSON 到 POST /api/agent/state（僅限本機 127.0.0.1 存取）。',
        '支援 state：idle / listening / thinking / speaking / working / error。',
        '可傳 source（顯示標籤）與 ttlSec（無更新幾秒後自動回 idle，預設 90 秒）。',
      ],
      quickInstallCmd: `node "${syncPath}" --source "自訂腳本" --state working --text "正在建置專案…"${urlArg}`,
      snippetTitle: 'PowerShell 呼叫範例',
      snippet: `Invoke-RestMethod -Method Post -Uri '${origin}/api/agent/state' -ContentType 'application/json' -Body '{"source":"MyScript","state":"working","expression":"focused","bubbleText":"正在編譯專案…","ttlSec":90}'`,
    },
  ];
}
