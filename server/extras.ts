import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { parseLedger, type Ledger } from "../shared/ledger.ts";
import type { extrasRpc } from "../shared/rpc.ts";
import { nameFromScript, parseRunRecord, projectDirName, runFromJournal, type WorkflowRun } from "../shared/workflows.ts";

/** Newest files read per folder; older runs are not shown. */
const MAX_FILES = 10;
const SESSION_ID = /^[A-Za-z0-9-]+$/;

const claudeDir = () => process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");

async function newest(dir: string, suffix: string, limit = MAX_FILES): Promise<string[]> {
  let names: string[];
  try {
    names = (await readdir(dir)).filter((name) => name.endsWith(suffix));
  } catch {
    return [];
  }
  const withTime = await Promise.all(
    names.map(async (name) => ({ name, mtime: (await stat(join(dir, name)).catch(() => null))?.mtimeMs ?? 0 })),
  );
  return withTime.sort((a, b) => b.mtime - a.mtime).slice(0, limit).map((entry) => entry.name);
}

async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return null; // Missing, or half-written by the orchestrator right now.
  }
}

async function readLedgers(root: string): Promise<Ledger[]> {
  const dir = join(root, ".hs-dev", "runs");
  const files = await newest(dir, ".json");
  const ledgers = await Promise.all(files.map(async (name) => parseLedger(join(dir, name), await readJson(join(dir, name)))));
  return ledgers.filter((ledger): ledger is Ledger => ledger !== null);
}

const sessionDir = (cwd: string, sessionId: string) => join(claudeDir(), "projects", projectDirName(cwd), sessionId);

async function readWorkflows(session: string): Promise<WorkflowRun[]> {
  const recordsDir = join(session, "workflows");
  const journalsDir = join(session, "subagents", "workflows");
  // Every run has a journal folder; pick the newest by it, then read its record if
  // there is one. Choosing by record first would leave older runs looking live.
  const runIds = await newest(journalsDir, "");
  const scripts = await readdir(join(recordsDir, "scripts")).catch(() => [] as string[]);
  const runs = await Promise.all(
    runIds.map(async (runId): Promise<WorkflowRun | null> => {
      const recorded = parseRunRecord(await readJson(join(recordsDir, `${runId}.json`)));
      if (recorded) return recorded;
      const journalPath = join(journalsDir, runId, "journal.jsonl");
      const journal = await readFile(journalPath, "utf8").catch(() => null);
      if (journal === null) return null;
      const info = await stat(journalPath).catch(() => null);
      const script = scripts.find((file) => nameFromScript(file, runId) !== null);
      return runFromJournal(runId, script ? nameFromScript(script, runId) : null, journal, info?.birthtimeMs ?? null, info?.mtimeMs ?? null);
    }),
  );
  return runs.filter((run): run is WorkflowRun => run !== null).sort((a, b) => (a.startTime ?? 0) - (b.startTime ?? 0));
}

type SubagentMeta = RpcOutput<typeof extrasRpc>["subagents"][string][number];
const MAX_SUBAGENTS = 50;

/**
 * Agent-tool sub-agents of one session. `agent-<id>.meta.json` holds the tool use
 * id that started it and whether it finished; the transcript's birth and
 * modification times stand in for start and last activity.
 */
async function readSubagents(session: string): Promise<SubagentMeta[]> {
  const dir = join(session, "subagents");
  const names = (await newest(dir, ".meta.json", MAX_SUBAGENTS)).filter((name) => /^agent-[A-Za-z0-9]+\.meta\.json$/.test(name));
  const metas = await Promise.all(
    names.map(async (name): Promise<SubagentMeta | null> => {
      const meta = await readJson(join(dir, name));
      const value = meta && typeof meta === "object" ? (meta as Record<string, unknown>) : null;
      if (typeof value?.toolUseId !== "string") return null;
      const agentId = name.slice("agent-".length, -".meta.json".length);
      const transcript = await stat(join(dir, `agent-${agentId}.jsonl`)).catch(() => null);
      const created = new Date(transcript?.birthtimeMs ?? 0).toISOString();
      return {
        toolUseId: value.toolUseId,
        agentId,
        agentType: typeof value.agentType === "string" ? value.agentType : null,
        description: typeof value.description === "string" ? value.description : null,
        finished: value.finished === true,
        createdAt: created,
        updatedAt: transcript ? new Date(transcript.mtimeMs).toISOString() : created,
      };
    }),
  );
  return metas.filter((meta): meta is SubagentMeta => meta !== null);
}

export async function readExtras(input: RpcInput<typeof extrasRpc>): Promise<RpcOutput<typeof extrasRpc>> {
  const roots = [...new Set(input.ledgerRoots)];
  const sessions = input.sessions.filter((s) => SESSION_ID.test(s.sessionId)).map((s) => ({ ...s, dir: sessionDir(s.cwd, s.sessionId) }));
  const [ledgerLists, workflowLists, subagentLists] = await Promise.all([
    Promise.all(roots.map(readLedgers)),
    Promise.all(sessions.map(async (s) => [s.agentId, await readWorkflows(s.dir)] as const)),
    Promise.all(sessions.map(async (s) => [s.agentId, await readSubagents(s.dir)] as const)),
  ]);
  return {
    ledgers: ledgerLists.flat(),
    workflows: Object.fromEntries(workflowLists.filter(([, runs]) => runs.length)),
    subagentIds: Object.fromEntries(subagentLists.flatMap(([, metas]) => metas.map((meta) => [meta.toolUseId, meta.agentId]))),
    subagents: Object.fromEntries(subagentLists.filter(([, metas]) => metas.length)),
  };
}
