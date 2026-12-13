/**
 * Zero-dependency OpenCode Plugin (compatible with both OpenCode V2 and V1)
 * for automatic Gemini Desktop Pet state synchronization.
 *
 * Installation:
 *   Place in ~/.config/opencode/plugins/gemini-pet-sync/index.js
 *   and register in ~/.config/opencode/opencode.json -> "plugins": ["..."]
 *
 * Optional environment variable:
 *   GEMINI_PET_URL=http://127.0.0.1:18995
 */

const BASE_URL = (process.env.GEMINI_PET_URL || 'http://127.0.0.1:18995').replace(/\/+$/, '');
const SOURCE = 'OpenCode';

function sendPetState(payload) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 700);
  fetch(`${BASE_URL}/api/agent/state`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: SOURCE, ...payload }),
    signal: controller.signal,
  })
    .catch(() => {})
    .finally(() => clearTimeout(timer));
}

function describeTool(toolName) {
  const name = String(toolName || '').trim();
  if (!name) return '正在執行工具…';
  if (/^(bash|shell|powershell)$/i.test(name)) return '正在執行終端機指令…';
  if (/^(edit|write|patch)$/i.test(name)) return '正在修改專案檔案…';
  if (/^(read|glob|grep)$/i.test(name)) return '正在搜尋與閱讀程式碼…';
  if (/^(websearch|webfetch|browser)/i.test(name)) return '正在查閱文件資料…';
  return `正在使用 ${name}…`;
}

export default {
  id: 'gemini-pet-sync',

  // OpenCode V2 Plugin API
  async setup(ctx) {
    const controller = new AbortController();

    if (ctx?.session?.hook) {
      try {
        await ctx.session.hook('prompt', () => {
          sendPetState({
            state: 'thinking',
            expression: 'focused',
            bubbleText: '收到新需求，正在思考中…',
            ttlSec: 120,
          });
        });
      } catch {
        // Ignore if host version lacks prompt hook
      }
    }

    if (ctx?.tool?.hook) {
      try {
        await ctx.tool.hook('execute.before', (event) => {
          sendPetState({
            state: 'working',
            expression: 'focused',
            bubbleText: describeTool(event?.tool),
            ttlSec: 120,
          });
        });
        await ctx.tool.hook('execute.after', (event) => {
          if (event?.status === 'error') {
            sendPetState({
              state: 'error',
              expression: 'surprised',
              bubbleText: `${event?.tool || '工具'} 執行失敗`,
              ttlSec: 25,
            });
          } else {
            sendPetState({
              state: 'thinking',
              expression: 'focused',
              bubbleText: '整理執行結果中…',
              ttlSec: 90,
            });
          }
        });
      } catch {
        // Ignore unsupported tool hooks
      }
    }

    if (ctx?.event?.subscribe) {
      void (async () => {
        try {
          for await (const event of ctx.event.subscribe({ signal: controller.signal })) {
            const type = event?.type;
            if (type === 'session.execution.started') {
              sendPetState({
                state: 'thinking',
                expression: 'focused',
                bubbleText: '開始處理任務…',
                ttlSec: 120,
              });
            } else if (type === 'session.execution.succeeded' || type === 'session.idle') {
              sendPetState({
                state: 'idle',
                expression: 'happy',
                bubbleText: 'OpenCode 任務完成囉 ✨',
                ttlSec: 0,
              });
            } else if (type === 'session.execution.failed' || type === 'session.error') {
              sendPetState({
                state: 'error',
                expression: 'surprised',
                bubbleText: 'OpenCode 執行發生錯誤',
                ttlSec: 25,
              });
            } else if (type === 'session.execution.interrupted') {
              sendPetState({
                state: 'idle',
                expression: 'default',
                bubbleText: '已暫停任務',
                ttlSec: 0,
              });
            }
          }
        } catch {
          // Stream closed or aborted
        }
      })();
    }

    return () => controller.abort();
  },

  // OpenCode V1 Plugin API fallback
  async server() {
    return {
      'tool.execute.before': async (input) => {
        sendPetState({
          state: 'working',
          expression: 'focused',
          bubbleText: describeTool(input?.tool),
          ttlSec: 120,
        });
      },
      'tool.execute.after': async () => {
        sendPetState({
          state: 'thinking',
          expression: 'focused',
          bubbleText: '整理工具結果中…',
          ttlSec: 90,
        });
      },
      event: async ({ event }) => {
        if (!event) return;
        if (event.type === 'session.idle') {
          sendPetState({
            state: 'idle',
            expression: 'happy',
            bubbleText: 'OpenCode 任務完成囉 ✨',
            ttlSec: 0,
          });
        } else if (event.type === 'session.error') {
          sendPetState({
            state: 'error',
            expression: 'surprised',
            bubbleText: 'OpenCode 執行發生錯誤',
            ttlSec: 25,
          });
        } else if (event.type === 'session.status' && event.properties?.status?.type === 'busy') {
          sendPetState({
            state: 'thinking',
            expression: 'focused',
            bubbleText: 'OpenCode 思考中…',
            ttlSec: 120,
          });
        }
      },
    };
  },
};
