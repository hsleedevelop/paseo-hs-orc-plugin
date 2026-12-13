# hs-orc

A [Paseo](https://paseo.sh) plugin that shows who directs whom. Open it from an agent and the right panel draws that agent's whole family: the orchestrator at the top, the sessions it started, the Claude Code sub-agents inside each session, and the Workflow runs with their agents.

It only observes. It never starts, stops or changes an agent.

![Graph view](docs/images/graph.png)
<!-- Screenshot: Graph view, left to right, with one running card (dotted border) -->

## What it shows

| Layer | Source |
| --- | --- |
| Child Paseo agents (sessions) | Paseo's `paseo.parent-agent-id` label, live |
| Claude Code sub-agents (Agent tool) | Paseo `agent.provider_subagents.update` events, the agent timeline, and the session's `subagents/*.meta.json` |
| Workflow runs and their agents | The session's `workflows/<runId>.json` and `subagents/workflows/<runId>/journal.jsonl` |
| hs-dev orchestrate runs | `.hs-dev/runs/*.json` ledgers in the project root, laid over the matching nodes |

The tree is rooted at the topmost ancestor of the agent you open it from, so a sub-session shows the orchestrator above it.

## Views

**Graph.** Cards joined by connectors. A wide panel lays them out left to right; a narrow one switches to an indented top-down tree, so it never scrolls sideways.

- A running card has a moving dotted border, and a flow runs along its connector.
- Press a card to select it (blue outline). Press it again to open that agent. A ↗ mark shows which cards can open; sub-agents and workflows have no tab.
- Each parent has a −/+N knob to collapse its subtree. **Collapse all** and **Expand all** keep the top card open.

![Top-down graph in a narrow panel](docs/images/graph-narrow.png)
<!-- Screenshot: Graph view, top-down, narrow Explorer -->

**List.** The same family as an indented list, with a spinning icon for running nodes. Tap a status icon for details: cost, context use, provider metrics and last activity.

![List view](docs/images/list.png)
<!-- Screenshot: List view with an orchestrate run (orchestrate 3/3 pass, T01–T03 chips) -->

Every card shows its state and elapsed time. A running card with no activity for 30 minutes gets a `⏸ 30분` flag. A child in another workspace is tagged `⎇`.

### hs-dev orchestrate overlay

When an [hs-dev](https://github.com/hsleedevelop) orchestrate run writes a ledger, each worker card shows its row (`2/3`) and Progress ticket (`T02`), and the orchestrator card shows `orchestrate k/N pass` with the goal. Ledger status (pass, blocked, skipped) wins over the agent's own state. Rows match workers by id first, then by step text.

## Opening it

- The **hs-orc** pill above the composer toggles the panel in the right Explorer. It appears only for agents that have a parent, a child, a sub-agent or a workflow, and shows `hs-orc · N 실행 중` while any of them run.
- Command Center (Cmd+K): **hs-orc 패널 열기**.

![Composer pill](docs/images/pill.png)
<!-- Screenshot: the hs-orc pill above the composer -->

## Requirements

- Paseo 0.21.1 or later, with plugins enabled on the daemon.
- Workflow, sub-agent file and ledger layers read Claude Code session files from the daemon machine (`$CLAUDE_CONFIG_DIR` or `~/.claude`). Other providers get the Paseo layers only.

## Install from source

```bash
git clone https://github.com/hsleedevelop/paseo-hs-orc-plugin.git
cd paseo-hs-orc-plugin
npm install
paseo plugin install "$PWD" --id hs-orc
```

After editing: `npm run typecheck && npm test`, then `paseo plugin reload hs-orc`.

## Data and limits

- Reads only: Paseo agent snapshots and events, and local files under the project root and the Claude config directory. Nothing is sent anywhere.
- The hs-dev ledger format is described only in prose, and real files already vary (`worker` / `worker_id`, `n` / `id`). Parsing is lenient and hides the overlay when a ledger cannot be read.
- Workflow and ledger files are re-read every 5 seconds while something in the family runs.
- Not yet verified on iOS and Android. Phones get half as many border dots.

Design notes and decisions are in [SPEC.md](SPEC.md) (Korean).

## License

No license file yet. `shared/subagents.ts` and parts of `client/graph.tsx` are adapted from [gyuha/paseo-agent-team](https://github.com/gyuha/paseo-agent-team) under MIT; see [NOTICE.md](NOTICE.md).
