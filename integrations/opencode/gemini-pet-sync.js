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

function describeToolBubble(toolName) {
  const name = String(toolName || '').trim();
  if (!name) return { bubbleText: 'Running tool…', bubbleKey: 'agentHooks.toolGeneric' };
  if (/^(bash|shell|powershell)$/i.test(name)) {
    return { bubbleText: 'Running terminal command…', bubbleKey: 'agentHooks.toolShell' };
  }
  if (/^(edit|write|patch)$/i.test(name)) {
    return { bubbleText: 'Editing code…', bubbleKey: 'agentHooks.toolEdit' };
  }
  if (/^(read|glob|grep)$/i.test(name)) {
    return { bubbleText: 'Searching & reading code…', bubbleKey: 'agentHooks.toolRead' };
  }
  if (/^(websearch|webfetch|browser)/i.test(name)) {
    return { bubbleText: 'Browsing web & docs…', bubbleKey: 'agentHooks.toolWeb' };
  }
  return { bubbleText: `Using tool: ${name}`, bubbleKey: 'agentHooks.toolNamed', bubbleParams: { name } };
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
            bubbleText: 'Got a new prompt, planning…',
            bubbleKey: 'agentHooks.promptThinking',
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
            ...describeToolBubble(event?.tool),
            ttlSec: 120,
          });
        });
        await ctx.tool.hook('execute.after', (event) => {
          if (event?.status === 'error') {
            const tool = event?.tool ? String(event.tool) : '';
            sendPetState({
              state: 'error',
              expression: 'panicked',
              ...(tool
                ? { bubbleText: `${tool} failed!`, bubbleKey: 'agentHooks.toolFailedNamed', bubbleParams: { tool } }
                : { bubbleText: 'Hit an error, checking…', bubbleKey: 'agentHooks.toolFailedGeneric' }),
              ttlSec: 25,
            });
          } else {
            sendPetState({
              state: 'thinking',
              expression: 'focused',
              bubbleText: 'Reviewing tool output…',
              bubbleKey: 'agentHooks.toolPost',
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
                bubbleText: 'Starting task…',
                bubbleKey: 'agentHooks.ocStarted',
                ttlSec: 120,
              });
            } else if (type === 'session.execution.succeeded' || type === 'session.idle') {
              sendPetState({
                state: 'idle',
                expression: 'proud',
                bubbleText: 'OpenCode task complete ✨',
                bubbleKey: 'agentHooks.ocDone',
                ttlSec: 0,
              });
            } else if (type === 'session.execution.failed' || type === 'session.error') {
              sendPetState({
                state: 'error',
                expression: 'panicked',
                bubbleText: 'OpenCode encountered an error',
                bubbleKey: 'agentHooks.ocError',
                ttlSec: 25,
              });
            } else if (type === 'session.execution.interrupted') {
              sendPetState({
                state: 'idle',
                expression: 'default',
                bubbleText: 'Task paused',
                bubbleKey: 'agentHooks.ocPaused',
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
          ...describeToolBubble(input?.tool),
          ttlSec: 120,
        });
      },
      'tool.execute.after': async () => {
        sendPetState({
          state: 'thinking',
          expression: 'focused',
          bubbleText: 'Reviewing tool output…',
          bubbleKey: 'agentHooks.toolPost',
          ttlSec: 90,
        });
      },
      event: async ({ event }) => {
        if (!event) return;
        if (event.type === 'session.idle') {
          sendPetState({
            state: 'idle',
            expression: 'proud',
            bubbleText: 'OpenCode task complete ✨',
            bubbleKey: 'agentHooks.ocDone',
            ttlSec: 0,
          });
        } else if (event.type === 'session.error') {
          sendPetState({
            state: 'error',
            expression: 'panicked',
            bubbleText: 'OpenCode encountered an error',
            bubbleKey: 'agentHooks.ocError',
            ttlSec: 25,
          });
        } else if (event.type === 'session.status' && event.properties?.status?.type === 'busy') {
          sendPetState({
            state: 'thinking',
            expression: 'focused',
            bubbleText: 'OpenCode thinking…',
            bubbleKey: 'agentHooks.ocThinking',
            ttlSec: 120,
          });
        }
      },
    };
  },
};
