import assert from "node:assert/strict";
import { test } from "node:test";
import { parseLedger } from "./ledger.ts";
import { applySubagentUpdate, mergeSubagents, type ProviderSubagent } from "./subagents.ts";
import { buildFamily, hasFamily, type OrcAgent, type OrcNode, rootOf, runningCount, STALE_MS, walk } from "./tree.ts";
import { parseRunRecord, runFromJournal } from "./workflows.ts";

const NOW = Date.parse("2026-12-13T10:00:00Z");
const iso = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();

function agent(id: string, parent?: string, extra: Partial<OrcAgent> = {}): OrcAgent {
  return {
    id,
    title: id,
    provider: "claude",
    model: "opus",
    mode: "auto",
    effort: null,
    status: "idle",
    workspaceId: "w1",
    cwd: "/p",
    labels: parent ? { "paseo.parent-agent-id": parent } : {},
    createdAt: iso(60),
    updatedAt: iso(1),
    archivedAt: null,
    activeTurnStartedAt: null,
    pendingPermissions: 0,
    attentionReason: null,
    sessionId: null,
    costUsd: null,
    contextUsed: null,
    contextMax: null,
    metrics: [],
    ...extra,
  };
}

function sub(id: string, parentAgentId: string, extra: Partial<ProviderSubagent> = {}): ProviderSubagent {
  return {
    id,
    parentAgentId,
    parentSubagentId: null,
    title: "Explore",
    description: id,
    status: "running",
    createdAt: iso(5),
    updatedAt: iso(1),
    toolCallId: null,
    ...extra,
  };
}

const ids = (node: OrcNode) => node.children.map((child) => child.id);

test("opening a grandchild roots the tree at the topmost ancestor and marks the grandchild", () => {
  const agents = [agent("orc"), agent("s1", "orc"), agent("s2", "orc"), agent("g1", "s1")];
  assert.equal(rootOf("g1", agents), "orc");
  const root = buildFamily({ focusId: "g1", agents, subagents: [], now: NOW })!;
  assert.equal(root.id, "orc");
  assert.deepEqual(ids(root), ["s1", "s2"]);
  const g1 = root.children[0]!.children[0]!;
  assert.equal(g1.id, "g1");
  assert.equal(g1.current, true);
  assert.equal(root.current, false);
});

test("a parent cycle does not loop", () => {
  const agents = [agent("a", "b"), agent("b", "a")];
  assert.ok(["a", "b"].includes(rootOf("a", agents)));
  assert.ok(buildFamily({ focusId: "a", agents, subagents: [], now: NOW }));
});

test("provider sub-agents hang under their agent, nested ones under their parent sub-agent", () => {
  const agents = [agent("orc"), agent("s1", "orc")];
  const subs = [sub("x", "s1"), sub("y", "s1", { parentSubagentId: "x" })];
  const root = buildFamily({ focusId: "s1", agents, subagents: subs, now: NOW })!;
  const s1 = root.children[0]!;
  assert.deepEqual(ids(s1), ["sub:s1:x"]);
  assert.deepEqual(ids(s1.children[0]!), ["sub:s1:y"]);
  assert.equal(s1.children[0]!.agentId, null, "a sub-agent cannot be opened");
});

test("three-level orchestrate shape: orchestrator → session → sub-agent", () => {
  const agents = [agent("orc", undefined, { status: "running", activeTurnStartedAt: iso(2) }), agent("s1", "orc", { status: "running" }), agent("s2", "orc")];
  const root = buildFamily({ focusId: "s2", agents, subagents: [sub("x", "s1")], now: NOW })!;
  assert.equal(root.children[0]!.children[0]!.kind, "subagent");
  assert.equal(runningCount(root), 3, "orc, s1 and x run; s2 is the focus and idle");
});

test("finished siblings are all kept in creation order; none are folded", () => {
  const subs = [
    ...Array.from({ length: 7 }, (_, i) => sub(`d${i}`, "orc", { status: "completed", createdAt: iso(20 - i) })),
    sub("live", "orc", { createdAt: iso(1) }),
  ];
  const root = buildFamily({ focusId: "orc", agents: [agent("orc")], subagents: subs, now: NOW })!;
  assert.equal(root.children.length, 8);
  assert.equal(root.folded.length, 0);
  assert.equal(root.children.at(-1)!.id, "sub:orc:live");
});

test("a running node with no activity for 30 minutes is stale, 29 minutes is not", () => {
  const subs = [sub("old", "orc", { updatedAt: new Date(NOW - STALE_MS).toISOString() }), sub("new", "orc", { updatedAt: iso(29) })];
  const root = buildFamily({ focusId: "orc", agents: [agent("orc")], subagents: subs, now: NOW })!;
  const byId = new Map(root.children.map((child) => [child.id, child]));
  assert.equal(byId.get("sub:orc:old")!.stale, true);
  assert.equal(byId.get("sub:orc:new")!.stale, false);
});

test("a child in another workspace is flagged", () => {
  const agents = [agent("orc"), agent("wt", "orc", { workspaceId: "w2" })];
  const root = buildFamily({ focusId: "orc", agents, subagents: [], now: NOW })!;
  assert.equal(root.children[0]!.otherWorkspace, true);
  assert.equal(root.otherWorkspace, false);
});

test("pill shows only for agents with a parent, a child, a sub-agent or a workflow", () => {
  const agents = [agent("solo"), agent("orc"), agent("s1", "orc")];
  const family = (focusId: string, subagents: ProviderSubagent[] = [], workflows = {}) =>
    hasFamily(buildFamily({ focusId, agents, subagents, workflows, now: NOW }));
  assert.equal(family("solo"), false);
  assert.equal(family("orc"), true);
  assert.equal(family("s1"), true);
  assert.equal(family("solo", [sub("x", "solo")]), true);
  const run = runFromJournal("wf_3", "w", "", NOW, NOW);
  assert.equal(family("solo", [], { solo: [run] }), true);
});

test("a ledger row recorded under the Agent tool's agent id matches a sub-agent keyed by its tool call id", () => {
  const ledger = parseLedger("f", { goal: "g", rows: [{ n: 1, step: "unrelated text", status: "pass", worker: "a5e1fda46be0a346d" }] })!;
  const subs = [sub("toolu_9", "orc", { toolCallId: "toolu_9", status: "completed" })];
  const root = buildFamily({ focusId: "orc", agents: [agent("orc")], subagents: subs, ledgers: [ledger], subagentIds: { toolu_9: "a5e1fda46be0a346d" }, now: NOW })!;
  assert.equal(root.children[0]!.ledger?.index, 1);
});

test("a workflow whose journal stopped changing 30 minutes ago is flagged", () => {
  const run = runFromJournal("wf_4", "w", '{"type":"started","agentId":"a","label":"x"}', NOW - STALE_MS - 1000, NOW - STALE_MS);
  const root = buildFamily({ focusId: "orc", agents: [agent("orc")], subagents: [], workflows: { orc: [run] }, now: NOW })!;
  assert.equal(root.children[0]!.stale, true);
});

test("ledger rows overlay matched workers by id, fall back to the step text, and set the orchestrator's summary", () => {
  const ledger = parseLedger("/p/.hs-dev/runs/r.json", {
    goal: "notes",
    rows: [
      { n: 1, step: "a.txt 작성", status: "pass", worker: "s1", ticket: "T01" },
      { id: 2, step: "b.txt 작성", status: "blocked", worker_id: "nope" },
      { n: 3, step: "join", status: "running" },
    ],
  })!;
  const agents = [agent("orc"), agent("s1", "orc", { status: "running" })];
  const subs = [sub("x", "orc", { description: "b.txt 작성" })];
  const root = buildFamily({ focusId: "orc", agents, subagents: subs, ledgers: [ledger], now: NOW })!;
  const s1 = root.children.find((child) => child.id === "s1")!;
  assert.equal(s1.ledger?.ticket, "T01");
  assert.equal(s1.ledger?.total, 3);
  assert.equal(s1.state, "done", "ledger status wins over Paseo's running");
  const x = root.children.find((child) => child.id === "sub:orc:x")!;
  assert.equal(x.ledger?.index, 2);
  assert.equal(x.state, "failed");
  assert.deepEqual(root.ledgerGoal, { goal: "notes", pass: 1, total: 3 });
});

test("a ledger with no matching row adds nothing", () => {
  const ledger = parseLedger("f", { goal: "g", rows: [{ step: "other", worker: "zzz" }] })!;
  const root = buildFamily({ focusId: "orc", agents: [agent("orc"), agent("s1", "orc")], subagents: [], ledgers: [ledger], now: NOW })!;
  assert.equal(root.ledgerGoal, null);
  assert.equal(root.children[0]!.ledger, null);
});

test("unusable ledgers parse to null", () => {
  assert.equal(parseLedger("f", null), null);
  assert.equal(parseLedger("f", { rows: [] }), null);
  assert.equal(parseLedger("f", { rows: "x" }), null);
});

test("workflow runs hang under their session with their agents", () => {
  const run = parseRunRecord({
    runId: "wf_1",
    workflowName: "spike",
    status: "completed",
    startTime: NOW - 5000,
    durationMs: 3000,
    totalTokens: 100,
    workflowProgress: [
      { type: "workflow_phase", title: "Probe" },
      { type: "workflow_agent", agentId: "a1", label: "probe", phaseTitle: "Probe", model: "haiku", state: "done", startedAt: NOW - 4000, durationMs: 2000, tokens: 100 },
    ],
  })!;
  const root = buildFamily({ focusId: "orc", agents: [agent("orc")], subagents: [], workflows: { orc: [run] }, now: NOW })!;
  const wf = root.children[0]!;
  assert.equal(wf.kind, "workflow");
  assert.equal(wf.state, "done");
  assert.equal(wf.children[0]!.title, "probe");
  assert.equal(wf.children[0]!.endedAt, NOW - 2000);
});

test("a live run rebuilt from its journal tolerates a half-written last line", () => {
  const journal = [
    '{"type":"launched"}',
    '{"type":"started","agentId":"a1","label":"one","phase":"P"}',
    '{"type":"started","agentId":"a2","label":"two","phase":"P"}',
    '{"type":"result","agentId":"a1","result":"ok"}',
    '{"type":"star',
  ].join("\n");
  const run = runFromJournal("wf_2", "live", journal, NOW, NOW);
  assert.equal(run.state, "running");
  assert.deepEqual(run.agents.map((a) => [a.label, a.state]), [["one", "done"], ["two", "running"]]);
});

test("live sub-agent updates replace the timeline fallback for the same tool call", () => {
  const fallback: ProviderSubagent[] = [sub("toolu_1", "orc", { status: "completed", toolCallId: "toolu_1" })];
  const live = applySubagentUpdate({}, {
    kind: "upsert",
    subagent: { id: "agent-9", parentAgentId: "orc", status: "running", createdAt: iso(2), updatedAt: iso(1), toolCallId: "toolu_1", title: "Explore", description: "d" },
  });
  const merged = mergeSubagents(fallback, live);
  assert.deepEqual(merged.map((s) => s.id), ["agent-9"]);
});

test("sub-agents whose parent ids form a loop stay visible at the top level", () => {
  const subs = [sub("a", "orc", { parentSubagentId: "b" }), sub("b", "orc", { parentSubagentId: "a" }), sub("c", "orc", { parentSubagentId: "a" })];
  const root = buildFamily({ focusId: "orc", agents: [agent("orc")], subagents: subs, now: NOW })!;
  const ids = new Set<string>();
  walk(root, (node) => ids.add(node.id));
  for (const id of ["a", "b", "c"]) assert.ok(ids.has(`sub:orc:${id}`), id);
});

test("an id match is never lost to an earlier row's step-text match", () => {
  const ledger = parseLedger("f", {
    goal: "g",
    rows: [
      { n: 1, step: "join", status: "blocked", worker: "gone" },
      { n: 2, step: "join", status: "pass", worker: "toolu_live" },
    ],
  })!;
  const subs = [sub("toolu_live", "orc", { toolCallId: "toolu_live", description: "join", status: "completed" })];
  const root = buildFamily({ focusId: "orc", agents: [agent("orc")], subagents: subs, ledgers: [ledger], now: NOW })!;
  assert.equal(root.children[0]!.ledger?.index, 2);
  assert.equal(root.children[0]!.state, "done");
});

test("a provider sub-agent mirroring a Workflow call is hidden when the workflow node is there", () => {
  const run = runFromJournal("wf_5", "demo", '{"type":"started","agentId":"a","label":"x"}', NOW, NOW);
  const subs = [sub("toolu_wf", "orc", { title: "Workflow", description: "Demo run" }), sub("toolu_x", "orc", { title: "Explore" })];
  const withRun = buildFamily({ focusId: "orc", agents: [agent("orc")], subagents: subs, workflows: { orc: [run] }, now: NOW })!;
  assert.deepEqual(withRun.children.map((n) => n.kind).sort(), ["subagent", "workflow"]);
  const withoutRun = buildFamily({ focusId: "orc", agents: [agent("orc")], subagents: subs, now: NOW })!;
  assert.equal(withoutRun.children.length, 2, "kept when no workflow data is available");
});

test("a late timeline event does not turn a finished sub-agent back into a running one", () => {
  const done = applySubagentUpdate({}, { kind: "upsert", subagent: { id: "s", parentAgentId: "orc", status: "completed", createdAt: iso(3), updatedAt: iso(2) } });
  const after = applySubagentUpdate(done, { kind: "timeline", parentAgentId: "orc", subagentId: "s", timestamp: iso(1) });
  assert.equal(after["orc:s"]!.status, "completed");
  const fresh = applySubagentUpdate({}, { kind: "timeline", parentAgentId: "orc", subagentId: "n", timestamp: iso(1) });
  assert.equal(fresh["orc:n"]!.status, "running");
});
