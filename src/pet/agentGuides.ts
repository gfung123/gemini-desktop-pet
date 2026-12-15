import { DEFAULT_LOCALE, getMessages, type SupportedLocale } from '../i18n/index.ts';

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

export function buildAgentGuides(
  serverOrigin: string,
  integrationsDir?: string,
  locale: SupportedLocale = DEFAULT_LOCALE
): AgentGuideEntry[] {
  const g = getMessages(locale).agentGuides;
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
      badge: g.opencode.badge,
      summary: g.opencode.summary,
      configPath: g.opencode.configPath,
      steps: [...g.opencode.steps],
      quickInstallCmd: `node "${installerPath}" --target opencode${urlArg}`,
      snippetTitle: g.opencode.snippetTitle,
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
      note: g.opencode.note,
    },
    {
      id: 'claude',
      label: 'Claude Code',
      badge: g.claude.badge,
      summary: g.claude.summary,
      configPath: g.claude.configPath,
      steps: [...g.claude.steps],
      quickInstallCmd: `node "${installerPath}" --target claude${urlArg}`,
      snippetTitle: g.claude.snippetTitle,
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
      note: g.claude.note,
    },
    {
      id: 'codex',
      label: 'Codex',
      badge: g.codex.badge,
      summary: g.codex.summary,
      configPath: g.codex.configPath,
      steps: [...g.codex.steps],
      quickInstallCmd: `node "${installerPath}" --target codex${urlArg}`,
      snippetTitle: g.codex.snippetTitle,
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
      note: g.codex.note,
    },
    {
      id: 'antigravity',
      label: 'Antigravity',
      badge: g.antigravity.badge,
      summary: g.antigravity.summary,
      configPath: g.antigravity.configPath,
      steps: [...g.antigravity.steps],
      quickInstallCmd: `node "${installerPath}" --target antigravity${urlArg}`,
      snippetTitle: g.antigravity.snippetTitle,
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
      note: g.antigravity.note,
    },
    {
      id: 'http',
      label: g.http.label,
      badge: g.http.badge,
      summary: g.http.summary,
      configPath: `${origin}/api/agent/state`,
      steps: [...g.http.steps],
      quickInstallCmd: `node "${syncPath}" --source "${g.http.sampleSource}" --state working --text "${g.http.sampleCliText}"${urlArg}`,
      snippetTitle: g.http.snippetTitle,
      snippet: `Invoke-RestMethod -Method Post -Uri '${origin}/api/agent/state' -ContentType 'application/json' -Body '{"source":"MyScript","state":"working","expression":"focused","bubbleText":"${g.http.samplePsText}","ttlSec":90}'`,
    },
  ];
}
