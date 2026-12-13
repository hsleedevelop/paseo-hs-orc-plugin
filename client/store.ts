import type { PluginPaseoApi } from "@getpaseo/plugin/client";
import { applySubagentUpdate, type ProviderSubagent, subagentsFromTimeline } from "../shared/subagents.ts";
import type { OrcAgent } from "../shared/tree.ts";

// One store per plugin start, shared by every pill and panel so the agent list
// and the sub-agent event stream are subscribed once, not once per agent tab.

type AgentEntry = Awaited<ReturnType<PluginPaseoApi["agents"]["list"]>>["entries"][number];
type AgentPayload = AgentEntry["agent"];

export interface StoreSnapshot {
  loaded: boolean;
  /** Last agent list failure, shown in the panel instead of an endless spinner. */
  error: string | null;
  agents: OrcAgent[];
  live: Record<string, ProviderSubagent>;
  /** Sub-agents read from each agent's timeline, until live events cover them. */
  bootstrap: Record<string, ProviderSubagent[]>;
}

/** The daemon rejects a page limit above 200 (`fetch_agents_request` schema). */
const PAGE = 200;
const MAX_PAGES = 5;
const REFRESH_MS = 1000;
const TIMELINE_MIN_MS = 5000;

function toOrcAgent(agent: AgentPayload): OrcAgent {
  const usage = agent.lastUsage;
  return {
    id: agent.id,
    title: agent.title,
    provider: agent.provider,
    model: agent.model,
    mode: agent.currentModeId ?? null,
    effort: agent.effectiveThinkingOptionId ?? agent.thinkingOptionId ?? null,
    status: agent.status,
    workspaceId: agent.workspaceId ?? null,
    cwd: agent.cwd,
    labels: agent.labels ?? {},
    createdAt: agent.createdAt,
    updatedAt: agent.updatedAt,
    archivedAt: agent.archivedAt ?? null,
    activeTurnStartedAt: agent.activeTurn?.startedAt ?? null,
    pendingPermissions: agent.pendingPermissions?.length ?? 0,
    attentionReason: agent.requiresAttention ? (agent.attentionReason ?? null) : null,
    sessionId: agent.persistence?.sessionId ?? null,
    costUsd: usage?.totalCostUsd ?? null,
    contextUsed: usage?.contextWindowUsedTokens ?? null,
    contextMax: usage?.contextWindowMaxTokens ?? null,
    metrics: (agent.sessionMetrics ?? []).map((metric) => ({ label: metric.label, value: metric.value })),
  };
}

export interface OrcStore {
  getSnapshot(): StoreSnapshot;
  subscribe(listener: () => void): () => void;
  /**
   * Reads the timeline of each agent whose `version` (its updatedAt) changed since
   * the last read, at most once per TIMELINE_MIN_MS. Safe to call on every render.
   * Re-reading keeps new sub-agents visible even if live sub-agent events never come.
   */
  ensureTimelines(agents: readonly { id: string; version: string }[]): void;
  dispose(): void;
}

export function createStore(paseo: PluginPaseoApi): OrcStore {
  let snapshot: StoreSnapshot = { loaded: false, error: null, agents: [], live: {}, bootstrap: {} };
  const listeners = new Set<() => void>();
  const requested = new Map<string, { version: string; at: number }>();
  const pending = new Map<string, ReturnType<typeof setTimeout>>();
  let disposed = false;
  const set = (patch: Partial<StoreSnapshot>) => {
    if (disposed) return;
    snapshot = { ...snapshot, ...patch };
    for (const listener of listeners) listener();
  };

  // Loads can overlap (a list event during a slow multi-page load); only the newest
  // may write its result or its error.
  let loadGen = 0;
  const load = async () => {
    const gen = ++loadGen;
    const agents: OrcAgent[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const result = await paseo.agents.list({ filter: { includeArchived: true }, page: { limit: PAGE, cursor } });
      agents.push(...result.entries.map((entry) => toOrcAgent(entry.agent)));
      if (!result.pageInfo.hasMore || !result.pageInfo.nextCursor) break;
      cursor = result.pageInfo.nextCursor;
    }
    if (gen === loadGen) set({ loaded: true, error: null, agents });
  };
  let timer: ReturnType<typeof setTimeout> | null = null;
  const refresh = () => {
    if (timer !== null) return;
    timer = setTimeout(() => {
      timer = null;
      const gen = loadGen + 1; // the generation this load() takes
      void load().catch((error: unknown) => {
        console.error("[hs-orc] agent list failed", error);
        if (gen === loadGen) set({ loaded: true, error: error instanceof Error ? error.message : String(error) });
      });
    }, REFRESH_MS);
  };
  refresh();
  const offAgents = paseo.agents.subscribe(refresh);
  let releaseList: (() => void) | null = null;
  void paseo.agents
    .list({ subscribe: {} })
    .then(({ subscription }) => {
      if (disposed) void subscription.release();
      else releaseList = () => void subscription.release();
    })
    .catch(() => {});

  const events = paseo.observeEvents(["agent.provider_subagents.update"]);
  const offEvents = events.subscribe({
    snapshot() {},
    update(message) {
      if (message.type === "agent.provider_subagents.update") set({ live: applySubagentUpdate(snapshot.live, message.payload) });
    },
  });

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    ensureTimelines(agents) {
      if (disposed) return;
      for (const { id, version } of agents) {
        const last = requested.get(id);
        if (last?.version === version || pending.has(id)) continue;
        const read = () => {
          pending.delete(id);
          requested.set(id, { version, at: Date.now() });
          void paseo.agents
            .ref(id)
            .timeline.refetch({ direction: "tail", limit: 200 })
            .then((page) => set({ bootstrap: { ...snapshot.bootstrap, [id]: subagentsFromTimeline(id, page.entries) } }))
            .catch(() => requested.delete(id));
        };
        const wait = last ? last.at + TIMELINE_MIN_MS - Date.now() : 0;
        if (wait <= 0) read();
        else pending.set(id, setTimeout(read, wait));
      }
    },
    dispose() {
      disposed = true;
      if (timer !== null) clearTimeout(timer);
      for (const id of pending.values()) clearTimeout(id);
      offAgents();
      offEvents();
      void events.release();
      releaseList?.();
      listeners.clear();
    },
  };
}
