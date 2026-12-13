import { type Ledger, type LedgerMatchTarget, type LedgerRow, ledgerSummary, matchLedger } from "./ledger.ts";
import type { ProviderSubagent } from "./subagents.ts";
import type { WorkflowRun, WorkflowState } from "./workflows.ts";

/** Label Paseo puts on an agent started by another agent (`create_agent`). */
export const PARENT_LABEL = "paseo.parent-agent-id";
/** Q17: a running node with no activity for this long is flagged. Matches orchestrate's fallback check. */
export const STALE_MS = 30 * 60 * 1000;

/** The part of a Paseo agent snapshot the tree needs. */
export interface OrcAgent {
  id: string;
  title: string | null;
  provider: string;
  model: string | null;
  /** Permission mode, like "auto". */
  mode: string | null;
  /** Thinking option, like "medium". */
  effort: string | null;
  status: string;
  workspaceId: string | null;
  cwd: string;
  labels: Record<string, string>;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  activeTurnStartedAt: string | null;
  pendingPermissions: number;
  attentionReason: string | null;
  sessionId: string | null;
  costUsd: number | null;
  contextUsed: number | null;
  contextMax: number | null;
  metrics: { label: string; value: string }[];
}

export type NodeKind = "agent" | "subagent" | "workflow" | "workflow-agent";
export type NodeState = "running" | "question" | "error" | "idle" | "done" | "failed";

export interface OrcNode {
  id: string;
  kind: NodeKind;
  title: string;
  /** Sub-agent type, workflow phase, or model. */
  caption: string | null;
  provider: string | null;
  model: string | null;
  mode: string | null;
  effort: string | null;
  state: NodeState;
  /** Creation time, used to order siblings (ms). */
  sortAt: number | null;
  /** Start of the span the elapsed time counts from (ms). */
  startedAt: number | null;
  /** End of that span for a finished node (ms); null while running. */
  endedAt: number | null;
  lastActivityAt: number | null;
  /** A Paseo agent the node opens; null for nodes that cannot be opened. */
  agentId: string | null;
  workspaceId: string | null;
  /** The node lives in a different workspace than its parent (Q18). */
  otherWorkspace: boolean;
  current: boolean;
  stale: boolean;
  details: { label: string; value: string }[];
  ledger: (LedgerRow & { total: number }) | null;
  ledgerGoal: { goal: string; pass: number; total: number } | null;
  /** Description used to match ledger rows when ids do not. */
  description: string | null;
  matchIds: string[];
  children: OrcNode[];
  /** Finished children folded away (Q11). */
  folded: OrcNode[];
}

const ms = (iso: string | null | undefined): number | null => {
  if (!iso) return null;
  const value = Date.parse(iso);
  return Number.isNaN(value) ? null : value;
};

export function parentOf(agent: OrcAgent): string | undefined {
  return agent.labels[PARENT_LABEL] || undefined;
}

/** The topmost ancestor present in `agents` (Q3). Stops at a missing parent or a cycle. */
export function rootOf(agentId: string, agents: readonly OrcAgent[]): string {
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  const seen = new Set<string>([agentId]);
  let current = agentId;
  for (;;) {
    const agent = byId.get(current);
    const parent = agent ? parentOf(agent) : undefined;
    if (!parent || !byId.has(parent) || seen.has(parent)) return current;
    seen.add(parent);
    current = parent;
  }
}

function agentState(agent: OrcAgent): NodeState {
  if (agent.pendingPermissions > 0 || agent.attentionReason === "permission") return "question";
  if (agent.status === "error" || agent.attentionReason === "error") return "error";
  if (agent.status === "running" || agent.status === "initializing") return "running";
  if (agent.archivedAt || agent.status === "closed") return "done";
  return "idle";
}

const percent = (used: number | null, max: number | null) =>
  used !== null && max ? `${Math.round((used / max) * 100)}%` : null;

function agentNode(agent: OrcAgent, focusId: string, parentWorkspace: string | null | undefined): OrcNode {
  const state = agentState(agent);
  const live = state === "running" || state === "question";
  const turnStart = ms(agent.activeTurnStartedAt);
  const updated = ms(agent.updatedAt);
  const details: { label: string; value: string }[] = [];
  if (agent.costUsd !== null) details.push({ label: "비용", value: `$${agent.costUsd.toFixed(2)}` });
  const ctx = percent(agent.contextUsed, agent.contextMax);
  if (ctx) details.push({ label: "context", value: ctx });
  details.push(...agent.metrics);
  return {
    id: agent.id,
    kind: "agent",
    title: agent.title?.trim() || agent.id.slice(0, 8),
    caption: [agent.labels.role, agent.provider].filter(Boolean).join(" · ") || null,
    provider: agent.provider,
    model: agent.model,
    mode: agent.mode,
    effort: agent.effort,
    state,
    sortAt: ms(agent.createdAt),
    startedAt: live ? (turnStart ?? updated) : ms(agent.createdAt),
    endedAt: live ? null : updated,
    lastActivityAt: Math.max(turnStart ?? 0, updated ?? 0) || null,
    agentId: agent.id,
    workspaceId: agent.workspaceId,
    otherWorkspace: parentWorkspace !== undefined && agent.workspaceId !== parentWorkspace,
    current: agent.id === focusId,
    stale: false,
    details,
    ledger: null,
    ledgerGoal: null,
    description: agent.title,
    matchIds: [agent.id, ...(agent.sessionId ? [agent.sessionId] : [])],
    children: [],
    folded: [],
  };
}

function subagentNode(sub: ProviderSubagent, parent: OrcAgent, aliases: Readonly<Record<string, string>>): OrcNode {
  const ids = [sub.id, ...(sub.toolCallId ? [sub.toolCallId] : [])];
  const state: NodeState = sub.status === "running" ? "running" : sub.status === "completed" ? "done" : "failed";
  const created = ms(sub.createdAt);
  const updated = ms(sub.updatedAt);
  return {
    id: `sub:${sub.parentAgentId}:${sub.id}`,
    kind: "subagent",
    title: sub.description?.trim() || sub.title || sub.id,
    caption: sub.title,
    provider: parent.provider,
    model: null,
    mode: null,
    effort: null,
    state,
    sortAt: created,
    startedAt: created,
    endedAt: state === "running" ? null : updated,
    lastActivityAt: updated,
    agentId: null,
    workspaceId: parent.workspaceId,
    otherWorkspace: false,
    current: false,
    stale: false,
    details: sub.description && sub.title ? [{ label: "유형", value: sub.title }] : [],
    ledger: null,
    ledgerGoal: null,
    description: sub.description,
    // A ledger records the Agent tool's agent id; Paseo may key the sub-agent by its tool call id.
    matchIds: [...ids, ...ids.flatMap((id) => (aliases[id] ? [aliases[id]] : []))],
    children: [],
    folded: [],
  };
}

const wfState = (state: WorkflowState): NodeState => (state === "running" ? "running" : state === "done" ? "done" : "failed");

function workflowNode(run: WorkflowRun, parent: OrcAgent): OrcNode {
  const details: { label: string; value: string }[] = [{ label: "에이전트", value: String(run.agents.length) }];
  if (run.totalTokens !== null) details.push({ label: "토큰", value: run.totalTokens.toLocaleString("en-US") });
  if (run.summary) details.push({ label: "요약", value: run.summary });
  const children = run.agents.map(
    (agent): OrcNode => ({
      id: `wf:${run.runId}:${agent.agentId}`,
      kind: "workflow-agent",
      title: agent.label,
      caption: agent.phase,
      provider: parent.provider,
      model: agent.model,
      mode: null,
      effort: null,
      state: wfState(agent.state),
      sortAt: agent.startedAt,
      startedAt: agent.startedAt,
      endedAt: agent.startedAt !== null && agent.durationMs !== null ? agent.startedAt + agent.durationMs : null,
      lastActivityAt: null,
      agentId: null,
      workspaceId: parent.workspaceId,
      otherWorkspace: false,
      current: false,
      stale: false,
      details: agent.tokens !== null ? [{ label: "토큰", value: agent.tokens.toLocaleString("en-US") }] : [],
      ledger: null,
      ledgerGoal: null,
      description: null,
      matchIds: [agent.agentId],
      children: [],
      folded: [],
    }),
  );
  return {
    id: `wf:${run.runId}`,
    kind: "workflow",
    title: run.name,
    caption: "workflow",
    provider: null,
    model: null,
    mode: null,
    effort: null,
    state: wfState(run.state),
    sortAt: run.startTime,
    startedAt: run.startTime,
    endedAt: run.startTime !== null && run.durationMs !== null ? run.startTime + run.durationMs : null,
    lastActivityAt: run.lastActivityAt,
    agentId: null,
    workspaceId: parent.workspaceId,
    otherWorkspace: false,
    current: false,
    stale: false,
    details,
    ledger: null,
    ledgerGoal: null,
    description: run.summary,
    matchIds: [run.runId],
    children,
    folded: [],
  };
}

const byCreation = (a: OrcNode, b: OrcNode) => (a.sortAt ?? 0) - (b.sortAt ?? 0);

/**
 * Children in creation order. Finished children are no longer folded away
 * (Q11 changed 2026-12-13): the panel collapses whole subtrees per parent instead.
 */
function arrange(children: OrcNode[]): Pick<OrcNode, "children" | "folded"> {
  return { children: [...children].sort(byCreation), folded: [] };
}

export interface FamilyInput {
  focusId: string;
  agents: readonly OrcAgent[];
  subagents: readonly ProviderSubagent[];
  workflows?: Readonly<Record<string, readonly WorkflowRun[]>>;
  ledgers?: readonly Ledger[];
  /** Tool use id → Agent-tool agent id, for ledger matching. */
  subagentIds?: Readonly<Record<string, string>>;
  now: number;
}

/** The focused agent's whole family, rooted at its topmost ancestor. Null when the agent is unknown. */
export function buildFamily(input: FamilyInput): OrcNode | null {
  const { focusId, agents, subagents, now } = input;
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  if (!byId.has(focusId)) return null;
  const childAgents = new Map<string, OrcAgent[]>();
  for (const agent of agents) {
    const parent = parentOf(agent);
    if (parent && byId.has(parent)) childAgents.set(parent, [...(childAgents.get(parent) ?? []), agent]);
  }
  const subsByParent = new Map<string, ProviderSubagent[]>();
  for (const sub of subagents) subsByParent.set(sub.parentAgentId, [...(subsByParent.get(sub.parentAgentId) ?? []), sub]);

  const visited = new Set<string>();
  const build = (agent: OrcAgent, parentWorkspace: string | null | undefined): OrcNode => {
    visited.add(agent.id);
    const node = agentNode(agent, focusId, parentWorkspace);
    // Paseo also reports a running Workflow call as a provider sub-agent titled
    // "Workflow"; the workflow node already shows it, with its agents.
    const runs = input.workflows?.[agent.id] ?? [];
    const subs = (subsByParent.get(agent.id) ?? []).filter((sub) => !(runs.length && sub.title === "Workflow"));
    const subNodes = new Map(subs.map((sub) => [sub.id, subagentNode(sub, agent, input.subagentIds ?? {})]));
    // Nested provider sub-agents hang under their parent sub-agent.
    const topSubs: OrcNode[] = [];
    const parentIdOf = new Map(subs.map((sub) => [sub.id, sub.parentSubagentId]));
    // A sub-agent whose parent chain loops back to itself (bad provider data) goes
    // to the top level; nesting it would leave the whole loop unreachable.
    const inCycle = (id: string) => {
      const seen = new Set<string>();
      for (let at = parentIdOf.get(id); at && parentIdOf.has(at); at = parentIdOf.get(at)) {
        if (at === id) return true;
        if (seen.has(at)) return false;
        seen.add(at);
      }
      return false;
    };
    for (const sub of subs) {
      const own = subNodes.get(sub.id)!;
      const parentSub = sub.parentSubagentId ? subNodes.get(sub.parentSubagentId) : undefined;
      if (parentSub && parentSub !== own && !inCycle(sub.id)) parentSub.children.push(own);
      else topSubs.push(own);
    }
    for (const sub of subNodes.values()) Object.assign(sub, arrange(sub.children));
    const kids = [
      ...(childAgents.get(agent.id) ?? []).filter((child) => !visited.has(child.id)).map((child) => build(child, agent.workspaceId)),
      ...topSubs,
      ...(input.workflows?.[agent.id] ?? []).map((run) => workflowNode(run, agent)),
    ];
    Object.assign(node, arrange(kids));
    return node;
  };
  const root = build(byId.get(rootOf(focusId, agents))!, undefined);
  applyLedger(root, input.ledgers ?? []);
  markStale(root, now);
  return root;
}

export function walk(node: OrcNode, visit: (node: OrcNode, parent: OrcNode | null) => void, parent: OrcNode | null = null) {
  visit(node, parent);
  for (const child of [...node.children, ...node.folded]) walk(child, visit, node);
}

/** Attaches the ledger with the most matched rows (Q15). Rows of other ledgers are ignored. */
function applyLedger(root: OrcNode, ledgers: readonly Ledger[]) {
  const nodes = new Map<string, { node: OrcNode; parent: OrcNode | null }>();
  walk(root, (node, parent) => nodes.set(node.id, { node, parent }));
  const targets: LedgerMatchTarget[] = [...nodes.values()]
    .filter(({ parent }) => parent !== null)
    .map(({ node }) => ({ nodeId: node.id, ids: node.matchIds, description: node.description }));
  let best: { ledger: Ledger; matches: Map<string, LedgerRow> } | null = null;
  for (const ledger of ledgers) {
    const matches = matchLedger(ledger, targets);
    if (matches.size && (!best || matches.size > best.matches.size)) best = { ledger, matches };
  }
  if (!best) return;
  const total = best.ledger.rows.length;
  let orchestrator: OrcNode | null = null;
  for (const [nodeId, row] of best.matches) {
    const entry = nodes.get(nodeId)!;
    entry.node.ledger = { ...row, total };
    if (row.status === "pass") entry.node.state = "done";
    else if (row.status === "blocked") entry.node.state = "failed";
    else if (row.status === "skipped") entry.node.state = "done";
    orchestrator ??= entry.parent;
  }
  if (orchestrator) orchestrator.ledgerGoal = { goal: best.ledger.goal, ...ledgerSummary(best.ledger) };
}

function markStale(root: OrcNode, now: number) {
  walk(root, (node) => {
    node.stale = node.state === "running" && node.lastActivityAt !== null && now - node.lastActivityAt >= STALE_MS;
  });
}

/** Q12: the family is more than the focused agent alone (an ancestor, a child, a sub-agent or a workflow). */
export function hasFamily(root: OrcNode | null): boolean {
  return root !== null && (!root.current || root.children.length > 0 || root.folded.length > 0);
}

/** Running nodes in the family other than the focused agent itself. */
export function runningCount(root: OrcNode): number {
  let count = 0;
  walk(root, (node) => {
    if (!node.current && (node.state === "running" || node.state === "question")) count++;
  });
  return count;
}

/** "3분 12초" style elapsed text. */
export function formatElapsed(fromMs: number, toMs: number): string {
  const seconds = Math.max(0, Math.floor((toMs - fromMs) / 1000));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h) return `${h}시간 ${m}분`;
  if (m) return `${m}분 ${s}초`;
  return `${s}초`;
}
