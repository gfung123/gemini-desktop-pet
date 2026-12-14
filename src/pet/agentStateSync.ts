import type { AgentSemanticState } from '../types/agentDriver.ts';
import type { AgentSyncSnapshot, PetPreviewRoutineId } from '../types/companionApi.ts';

const DEFAULT_EXPR_BY_STATE: Record<AgentSemanticState, string> = {
  idle: 'default',
  listening: 'curious',
  thinking: 'focused',
  speaking: 'happy',
  working: 'focused',
  error: 'panicked',
};

export interface AgentTransitionDecision {
  expressionId: string;
  durationMs: number;
  shouldRecordInteraction: boolean;
}

/**
 * Resolves the authoritative expression and hold duration for an Agent state
 * transition so active states keep their full TTL and completing a task
 * celebrates with `'proud'` when no explicit expression was provided.
 */
export function resolveAgentStateTransition(
  prevState: AgentSemanticState,
  agent: AgentSyncSnapshot
): AgentTransitionDecision {
  if (agent.state === 'idle') {
    const explicit =
      agent.expression && agent.expression !== 'default' ? agent.expression : '';
    const expressionId = explicit || (prevState !== 'idle' ? 'proud' : 'default');
    return {
      expressionId,
      durationMs: expressionId === 'default' ? 1200 : 3200,
      shouldRecordInteraction: false,
    };
  }

  const ttlSec = typeof agent.ttlSec === 'number' && Number.isFinite(agent.ttlSec) && agent.ttlSec > 0
    ? agent.ttlSec
    : 90;
  const expressionId =
    agent.expression && agent.expression.trim()
      ? agent.expression.trim()
      : DEFAULT_EXPR_BY_STATE[agent.state] || 'focused';

  return {
    expressionId,
    durationMs: Math.max(8000, Math.round(ttlSec * 1000)),
    shouldRecordInteraction: true,
  };
}

/**
 * Ensures an `agent:bubble` event never shortens an active Agent state's
 * expression hold window.
 */
export function resolveAgentBubbleHoldMs(
  nowMs: number,
  currentUntilMs: number,
  requestedDurationMs: number,
  activeAgentState: AgentSemanticState
): number {
  const base = Math.max(1000, requestedDurationMs || 5000);
  if (activeAgentState === 'idle') return base;
  const remaining = Math.max(0, currentUntilMs - nowMs);
  return Math.max(base, remaining);
}

/**
 * Guards manual routine previews when an external AI Agent is actively running,
 * preventing preview from wiping the active Agent expression and immediately resetting.
 */
export function resolveRoutinePreviewGuard(
  activeAgentState: AgentSemanticState,
  activity: PetPreviewRoutineId
): { allowed: boolean; reason?: 'agent_active' } {
  if (activeAgentState !== 'idle' && activity !== 'reset') {
    return { allowed: false, reason: 'agent_active' };
  }
  return { allowed: true };
}

/**
 * AgentDriver (Priority 3) must yield to both manual headpat (Priority 1)
 * and companion chat thinking (Priority 2).
 */
export function shouldSampleAgentDriver(flags: {
  headpatActive: boolean;
  chatThinking: boolean;
}): boolean {
  return !flags.headpatActive && !flags.chatThinking;
}
