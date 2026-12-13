import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

const ledgerRow = z.object({
  index: z.number(),
  step: z.string(),
  status: z.enum(["pending", "running", "pass", "blocked", "skipped"]).nullable(),
  workerId: z.string().nullable(),
  ticket: z.string().nullable(),
});

const workflowState = z.enum(["running", "done", "failed"]);

const workflowRun = z.object({
  runId: z.string(),
  name: z.string(),
  summary: z.string().nullable(),
  state: workflowState,
  startTime: z.number().nullable(),
  durationMs: z.number().nullable(),
  totalTokens: z.number().nullable(),
  lastActivityAt: z.number().nullable(),
  agents: z.array(
    z.object({
      agentId: z.string(),
      label: z.string(),
      phase: z.string().nullable(),
      model: z.string().nullable(),
      state: workflowState,
      startedAt: z.number().nullable(),
      durationMs: z.number().nullable(),
      tokens: z.number().nullable(),
    }),
  ),
});

/** Files Paseo does not see: orchestrate ledgers and Workflow runs. */
export const extrasRpc = defineRpc({
  name: "hs-orc.extras",
  input: z.object({
    /** Project roots to look in for `.hs-dev/runs/*.json`. */
    ledgerRoots: z.array(z.string()).max(20),
    /** Claude sessions whose Workflow runs to read, keyed by Paseo agent id. */
    sessions: z.array(z.object({ agentId: z.string(), cwd: z.string(), sessionId: z.string() })).max(100),
  }),
  output: z.object({
    ledgers: z.array(z.object({ file: z.string(), goal: z.string(), rows: z.array(ledgerRow) })),
    workflows: z.record(z.string(), z.array(workflowRun)),
    /** Claude Code Agent-tool sub-agents: tool use id → agent id, from `subagents/*.meta.json`. */
    subagentIds: z.record(z.string(), z.string()),
    /**
     * The same sub-agents per Paseo agent. The timeline fallback only reaches the
     * last 200 entries, so sub-agents started early in a long session come from here.
     */
    subagents: z.record(
      z.string(),
      z.array(
        z.object({
          toolUseId: z.string(),
          agentId: z.string(),
          agentType: z.string().nullable(),
          description: z.string().nullable(),
          finished: z.boolean(),
          createdAt: z.string(),
          updatedAt: z.string(),
        }),
      ),
    ),
  }),
});
