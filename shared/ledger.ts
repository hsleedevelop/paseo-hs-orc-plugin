// Reads hs-dev orchestrate ledgers (`.hs-dev/runs/*.json`). Their shape is only
// described in prose in hs-dev's SKILL.md, and real files already drift
// (`worker` vs `worker_id`, `n` vs `id`, ticket absent before 0.7.2), so every
// field is optional and unknown names are ignored rather than rejected.

export type LedgerStatus = "pending" | "running" | "pass" | "blocked" | "skipped";

export interface LedgerRow {
  index: number;
  step: string;
  status: LedgerStatus | null;
  workerId: string | null;
  ticket: string | null;
}

export interface Ledger {
  file: string;
  goal: string;
  rows: LedgerRow[];
}

type Rec = Record<string, unknown>;
const record = (value: unknown): Rec | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Rec) : null;
const firstText = (row: Rec, keys: readonly string[]): string | null => {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
};
const STATUSES: readonly LedgerStatus[] = ["pending", "running", "pass", "blocked", "skipped"];

/** Returns null when the value has no usable rows, so the caller hides the overlay. */
export function parseLedger(file: string, value: unknown): Ledger | null {
  const root = record(value);
  const rows = Array.isArray(root?.rows) ? root.rows : null;
  if (!root || !rows?.length) return null;
  const parsed = rows.flatMap((raw, position): LedgerRow[] => {
    const row = record(raw);
    if (!row) return [];
    const status = typeof row.status === "string" ? row.status.toLowerCase() : null;
    const ticket = firstText(row, ["ticket", "ticketId", "ticket_id"]);
    return [
      {
        index: typeof row.n === "number" ? row.n : typeof row.id === "number" ? row.id : position + 1,
        step: firstText(row, ["step", "title", "name"]) ?? `#${position + 1}`,
        status: STATUSES.includes(status as LedgerStatus) ? (status as LedgerStatus) : null,
        workerId: firstText(row, ["worker", "worker_id", "workerId", "agent_id", "agentId", "session_id", "sessionId"]),
        ticket: ticket && /^T\d+$/i.test(ticket) ? ticket.toUpperCase() : null,
      },
    ];
  });
  if (!parsed.length) return null;
  return { file, goal: typeof root.goal === "string" ? root.goal : "", rows: parsed };
}

export interface LedgerMatchTarget {
  /** Tree node id the overlay attaches to. */
  nodeId: string;
  /** Ids the worker may be recorded under: Paseo agent id, sub-agent id, tool call id. */
  ids: readonly string[];
  /** Sub-agent description, a fallback when no id matches. */
  description: string | null;
}

/**
 * Maps ledger rows to tree nodes. Id matches are made first for every row; only
 * then do rows with no id match fall back to a node whose description equals the
 * step (orchestrate passes the step as the Agent call description). One pass would
 * let an earlier row's text match take a node that a later row names by id, as
 * when a retried step's dead first worker shares the step text with the live one.
 */
export function matchLedger(ledger: Ledger, targets: readonly LedgerMatchTarget[]): Map<string, LedgerRow> {
  const result = new Map<string, LedgerRow>();
  const used = new Set<string>();
  const matched = new Set<LedgerRow>();
  const take = (row: LedgerRow, target: LedgerMatchTarget | undefined) => {
    if (!target) return;
    used.add(target.nodeId);
    matched.add(row);
    result.set(target.nodeId, row);
  };
  for (const row of ledger.rows) {
    if (row.workerId) take(row, targets.find((t) => !used.has(t.nodeId) && t.ids.includes(row.workerId!)));
  }
  for (const row of ledger.rows) {
    if (!matched.has(row)) take(row, targets.find((t) => !used.has(t.nodeId) && t.description !== null && t.description.trim() === row.step));
  }
  return result;
}

export function ledgerSummary(ledger: Ledger): { pass: number; total: number } {
  return { pass: ledger.rows.filter((row) => row.status === "pass").length, total: ledger.rows.length };
}
