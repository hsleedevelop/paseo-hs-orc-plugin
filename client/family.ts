import { useRpc } from "@getpaseo/plugin/client";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { extrasRpc } from "../shared/rpc.ts";
import type { RpcOutput } from "@getpaseo/plugin";
import { mergeSubagents, type ProviderSubagent } from "../shared/subagents.ts";
import { buildFamily, hasFamily, type OrcAgent, type OrcNode, parentOf, rootOf, walk } from "../shared/tree.ts";
import type { WorkflowRun } from "../shared/workflows.ts";
import type { OrcStore, StoreSnapshot } from "./store.ts";

let current: OrcStore | null = null;
const EMPTY: StoreSnapshot = { loaded: false, error: null, agents: [], live: {}, bootstrap: {} };
/** Q4/A: workflow and ledger files are re-read this often while anything in the family runs. */
const EXTRAS_LIVE_MS = 5000;

const swapListeners = new Set<() => void>();

export function setStore(store: OrcStore | null) {
  current = store;
  for (const listener of swapListeners) listener();
}

// Module-level so useSyncExternalStore sees the same function every render and
// does not resubscribe each tick; it also follows a store swapped by setStore.
function subscribeStore(listener: () => void): () => void {
  swapListeners.add(listener);
  let off = current?.subscribe(listener) ?? (() => {});
  const swap = () => {
    off();
    off = current?.subscribe(listener) ?? (() => {});
  };
  swapListeners.add(swap);
  return () => {
    off();
    swapListeners.delete(listener);
    swapListeners.delete(swap);
  };
}

const readStore = () => current?.getSnapshot() ?? EMPTY;

function useStore(): StoreSnapshot {
  return useSyncExternalStore(subscribeStore, readStore);
}

/** Ticks every `intervalMs` while `active`, for elapsed times. */
export function useNow(active: boolean, intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now()); // The last tick may be minutes old when this turns active.
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [active, intervalMs]);
  return active ? now : Date.now();
}

/** Paseo agents in the focused agent's family: its topmost ancestor and every descendant. */
function familyAgents(focusId: string, agents: readonly OrcAgent[]): OrcAgent[] {
  const rootId = rootOf(focusId, agents);
  const children = new Map<string, OrcAgent[]>();
  for (const agent of agents) {
    const parent = parentOf(agent);
    if (parent) children.set(parent, [...(children.get(parent) ?? []), agent]);
  }
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  const result: OrcAgent[] = [];
  const seen = new Set<string>();
  const visit = (id: string) => {
    const agent = byId.get(id);
    if (!agent || seen.has(id)) return;
    seen.add(id);
    result.push(agent);
    for (const child of children.get(id) ?? []) visit(child.id);
  };
  visit(rootId);
  return result;
}

export interface FamilyView {
  loaded: boolean;
  error: string | null;
  root: OrcNode | null;
  hasFamily: boolean;
  running: boolean;
  now: number;
}

/** Everything the pill and the panel show for one agent. `withExtras` reads ledgers and workflows. */
export function useFamily(agentId: string, withExtras: boolean): FamilyView {
  const snapshot = useStore();
  const members = useMemo(() => (snapshot.loaded ? familyAgents(agentId, snapshot.agents) : []), [agentId, snapshot.agents, snapshot.loaded]);
  const timelineKey = members
    .filter((agent) => !agent.archivedAt)
    .map((agent) => `${agent.id}@${agent.updatedAt}`)
    .join(",");
  useEffect(() => {
    current?.ensureTimelines(members.filter((agent) => !agent.archivedAt).map((agent) => ({ id: agent.id, version: agent.updatedAt })));
    // timelineKey stands for `members`, which is a new array on every agent list refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timelineKey]);
  const callExtras = useRpc(extrasRpc);
  const extrasInput = useMemo(
    () => ({
      ledgerRoots: [...new Set(members.map((agent) => agent.cwd))],
      sessions: members.flatMap((agent) => (agent.sessionId && agent.provider === "claude" ? [{ agentId: agent.id, cwd: agent.cwd, sessionId: agent.sessionId }] : [])),
    }),
    [members],
  );
  // Read by refetchInterval; set below once sub-agents are known.
  const anyRunningRef = useRef(false);
  const extras = useQuery({
    queryKey: ["hs-orc", "extras", extrasInput],
    queryFn: () => callExtras(extrasInput),
    // A new child changes the key; keep the last result meanwhile so workflow and
    // session-file nodes do not blink out for one fetch.
    placeholderData: keepPreviousData,
    enabled: withExtras && extrasInput.sessions.length + extrasInput.ledgerRoots.length > 0,
    // A background Workflow leaves its agent idle between notifications, so a live run keeps polling too.
    refetchInterval: (query) => (anyRunningRef.current || workflowsRunning(query.state.data?.workflows) ? EXTRAS_LIVE_MS : false),
  });
  // Sub-agents from session files first, then the timeline (same tool call ids), then live events.
  const subagents = useMemo(
    (): ProviderSubagent[] =>
      mergeSubagents(
        [
          ...members.flatMap((agent) => (extras.data?.subagents[agent.id] ?? []).map((meta) => metaToSubagent(agent.id, meta))),
          ...members.flatMap((agent) => snapshot.bootstrap[agent.id] ?? []),
        ],
        snapshot.live,
      ),
    [members, extras.data, snapshot.bootstrap, snapshot.live],
  );
  const anyRunning: boolean = members.some((agent) => agent.status === "running") || subagents.some((sub) => sub.status === "running");
  anyRunningRef.current = anyRunning;
  const extrasRunning = workflowsRunning(extras.data?.workflows);
  // The last ledger and workflow writes land as the family goes idle; read once more then.
  const wasRunning = useRef(anyRunning);
  useEffect(() => {
    if (wasRunning.current && !anyRunning && withExtras) void extras.refetch();
    wasRunning.current = anyRunning;
  }, [anyRunning, withExtras, extras]);
  const running = anyRunning || extrasRunning;
  const now = useNow(running);

  const root = useMemo(
    () =>
      snapshot.loaded
        ? buildFamily({
            focusId: agentId,
            agents: members,
            subagents,
            workflows: withExtras ? extras.data?.workflows : undefined,
            ledgers: withExtras ? extras.data?.ledgers : undefined,
            subagentIds: withExtras ? extras.data?.subagentIds : undefined,
            now,
          })
        : null,
    [agentId, members, subagents, extras.data, withExtras, snapshot.loaded, now],
  );
  return {
    loaded: snapshot.loaded,
    error: snapshot.error,
    root,
    hasFamily: hasFamily(root),
    running,
    now,
  };
}

type SubagentMeta = RpcOutput<typeof extrasRpc>["subagents"][string][number];

function metaToSubagent(parentAgentId: string, meta: SubagentMeta): ProviderSubagent {
  return {
    id: meta.toolUseId,
    parentAgentId,
    parentSubagentId: null,
    title: meta.agentType,
    description: meta.description,
    status: meta.finished ? "completed" : "running",
    createdAt: meta.createdAt,
    updatedAt: meta.updatedAt,
    toolCallId: meta.toolUseId,
  };
}

function workflowsRunning(workflows: Record<string, readonly WorkflowRun[]> | undefined): boolean {
  return Object.values(workflows ?? {}).some((runs) => runs.some((run) => run.state === "running"));
}

export function countNodes(root: OrcNode): number {
  let count = 0;
  walk(root, () => count++);
  return count;
}
