// Adapted from gyuha/paseo-agent-team shared/subagents.ts (MIT, see NOTICE.md).
// Changes: keeps toolCallId so ledger rows can match a sub-agent, and drops the
// dashboard adapter, which hs-orc replaces with its own tree builder.

export type SubagentStatus = "running" | "completed" | "failed" | "canceled";

export type ProviderSubagent = {
  id: string;
  parentAgentId: string;
  parentSubagentId: string | null;
  title: string | null;
  description: string | null;
  status: SubagentStatus;
  createdAt: string;
  updatedAt: string;
  toolCallId: string | null;
};

type Rec = Record<string, unknown>;
const record = (value: unknown): Rec | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Rec) : null;
const text = (value: unknown): string | null => (typeof value === "string" ? value : null);
const STATUSES: readonly SubagentStatus[] = ["running", "completed", "failed", "canceled"];
// A timeline tool call reports its own status words; anything not live counts as finished.
const statusOf = (value: unknown): SubagentStatus =>
  value === "running" || value === "failed" || value === "canceled" ? value : "completed";
const keyOf = (agent: ProviderSubagent) => `${agent.parentAgentId}:${agent.id}`;

/** Tool-call history fills the tree until live sub-agent updates arrive. */
export function subagentsFromTimeline(parentAgentId: string, entries: readonly unknown[]): ProviderSubagent[] {
  return entries.flatMap((entry) => {
    const value = record(entry);
    const item = record(value?.item);
    const detail = record(item?.detail);
    if (item?.type !== "tool_call" || detail?.type !== "sub_agent") return [];
    if (typeof item.callId !== "string" || typeof value?.timestamp !== "string") return [];
    return [
      {
        id: item.callId,
        parentAgentId,
        parentSubagentId: null,
        title: text(detail.subAgentType),
        description: text(detail.description),
        status: statusOf(item.status),
        createdAt: value.timestamp,
        updatedAt: value.timestamp,
        toolCallId: item.callId,
      },
    ];
  });
}

/** Applies an `agent.provider_subagents.update` payload without mutating the previous map. */
export function applySubagentUpdate(
  current: Record<string, ProviderSubagent>,
  payload: unknown,
): Record<string, ProviderSubagent> {
  const value = record(payload);
  if (value?.kind === "upsert") {
    const agent = record(value.subagent);
    if (
      !agent ||
      typeof agent.id !== "string" ||
      typeof agent.parentAgentId !== "string" ||
      typeof agent.createdAt !== "string" ||
      typeof agent.updatedAt !== "string" ||
      !STATUSES.includes(agent.status as SubagentStatus)
    )
      return current;
    const next: ProviderSubagent = {
      id: agent.id,
      parentAgentId: agent.parentAgentId,
      parentSubagentId: text(agent.parentSubagentId),
      title: text(agent.title),
      description: text(agent.description),
      status: agent.status as SubagentStatus,
      createdAt: agent.createdAt,
      updatedAt: agent.updatedAt,
      toolCallId: text(agent.toolCallId),
    };
    return { ...current, [keyOf(next)]: next };
  }
  if (typeof value?.parentAgentId !== "string" || typeof value.subagentId !== "string") return current;
  const key = `${value.parentAgentId}:${value.subagentId}`;
  if (value.kind === "remove") {
    if (!Object.hasOwn(current, key)) return current;
    const next = { ...current };
    delete next[key];
    return next;
  }
  if (value.kind === "timeline" && typeof value.timestamp === "string") {
    const previous: ProviderSubagent = current[key] ?? {
      id: value.subagentId,
      parentAgentId: value.parentAgentId,
      parentSubagentId: null,
      title: null,
      description: null,
      status: "running",
      createdAt: value.timestamp,
      updatedAt: value.timestamp,
      toolCallId: null,
    };
    // Only refresh activity: a late or replayed timeline event must not turn a
    // finished sub-agent back into a running one. A new entry already starts running.
    return { ...current, [key]: { ...previous, updatedAt: value.timestamp } };
  }
  return current;
}

/**
 * Live entries win over the timeline fallback. The live id and the timeline id
 * (the tool call id) can differ for one sub-agent, so a live entry also hides the
 * fallback entry that carries its toolCallId.
 */
export function mergeSubagents(
  bootstrap: readonly ProviderSubagent[],
  live: Record<string, ProviderSubagent>,
): ProviderSubagent[] {
  const liveValues = Object.values(live);
  const covered = new Set(liveValues.flatMap((agent) => (agent.toolCallId ? [`${agent.parentAgentId}:${agent.toolCallId}`] : [])));
  const merged = new Map<string, ProviderSubagent>();
  for (const agent of bootstrap) if (!covered.has(keyOf(agent))) merged.set(keyOf(agent), agent);
  for (const agent of liveValues) merged.set(keyOf(agent), agent);
  return [...merged.values()];
}
