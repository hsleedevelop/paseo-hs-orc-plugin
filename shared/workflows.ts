// Claude Code Workflow runs, read from the session folder. Paseo shows a Workflow
// call only as an opaque tool call, so the files are the one source (SPEC.md,
// "workflow spike"). Layout seen on 2026-12-13:
//   <session>/workflows/<runId>.json                  written when the run ends
//   <session>/subagents/workflows/<runId>/journal.jsonl  grows while it runs
//   <session>/workflows/scripts/<name>-<runId>.js     the script

export type WorkflowState = "running" | "done" | "failed";

export interface WorkflowAgent {
  agentId: string;
  label: string;
  phase: string | null;
  model: string | null;
  state: WorkflowState;
  startedAt: number | null;
  durationMs: number | null;
  tokens: number | null;
}

export interface WorkflowRun {
  runId: string;
  name: string;
  summary: string | null;
  state: WorkflowState;
  startTime: number | null;
  durationMs: number | null;
  totalTokens: number | null;
  /** Last journal write for a run without a record (ms); drives the stale flag. */
  lastActivityAt: number | null;
  agents: WorkflowAgent[];
}

type Rec = Record<string, unknown>;
const record = (value: unknown): Rec | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Rec) : null;
const str = (value: unknown): string | null => (typeof value === "string" && value ? value : null);
const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

function stateOf(value: unknown): WorkflowState {
  if (value === "done" || value === "completed") return "done";
  if (value === "failed" || value === "error" || value === "killed" || value === "cancelled" || value === "canceled") return "failed";
  return "running";
}

/** A finished run's record. Returns null for anything without a runId. */
export function parseRunRecord(value: unknown): WorkflowRun | null {
  const run = record(value);
  const runId = str(run?.runId);
  if (!run || !runId) return null;
  const progress = Array.isArray(run.workflowProgress) ? run.workflowProgress : [];
  const agents = progress.flatMap((raw): WorkflowAgent[] => {
    const item = record(raw);
    if (item?.type !== "workflow_agent" || !str(item.agentId)) return [];
    return [
      {
        agentId: item.agentId as string,
        label: str(item.label) ?? (item.agentId as string),
        phase: str(item.phaseTitle),
        model: str(item.model),
        state: stateOf(item.state),
        startedAt: num(item.startedAt),
        durationMs: num(item.durationMs),
        tokens: num(item.tokens),
      },
    ];
  });
  return {
    runId,
    name: str(run.workflowName) ?? runId,
    summary: str(run.summary),
    state: stateOf(run.status),
    startTime: num(run.startTime),
    durationMs: num(run.durationMs),
    totalTokens: num(run.totalTokens),
    lastActivityAt: null,
    agents,
  };
}

/**
 * A run that has no record yet, rebuilt from its journal. Journal lines carry no
 * timestamps, so times come from the caller (the journal file's birth and
 * modification times). A run killed before writing its record looks the same, so
 * it stays "running" and the stale flag marks it once the journal stops changing.
 */
export function runFromJournal(
  runId: string,
  name: string | null,
  journal: string,
  startTime: number | null,
  lastActivityAt: number | null,
): WorkflowRun {
  const agents = new Map<string, WorkflowAgent>();
  for (const line of journal.split("\n")) {
    if (!line.trim()) continue;
    let entry: Rec | null;
    try {
      entry = record(JSON.parse(line));
    } catch {
      continue; // The last line can be half-written while the run is live.
    }
    const agentId = str(entry?.agentId);
    if (!entry || !agentId) continue;
    if (entry.type === "started") {
      agents.set(agentId, {
        agentId,
        label: str(entry.label) ?? agentId,
        phase: str(entry.phase),
        model: null,
        state: "running",
        startedAt: null,
        durationMs: null,
        tokens: null,
      });
    } else if (entry.type === "result") {
      const previous = agents.get(agentId);
      if (previous) agents.set(agentId, { ...previous, state: "done" });
    }
  }
  return {
    runId,
    name: name ?? runId,
    summary: null,
    state: "running",
    startTime,
    durationMs: null,
    totalTokens: null,
    lastActivityAt,
    agents: [...agents.values()],
  };
}

/** `<name>-<runId>.js` → name. */
export function nameFromScript(fileName: string, runId: string): string | null {
  const suffix = `-${runId}.js`;
  return fileName.endsWith(suffix) ? fileName.slice(0, -suffix.length) || null : null;
}

/** Claude Code's project folder name for a cwd. */
export function projectDirName(cwd: string): string {
  return cwd.replace(/[^A-Za-z0-9]/g, "-");
}
