# hs-orc: Paseo 오케스트레이션 관계 패널

확정: 2026-12-13, grilling 3라운드(Q1~Q22) 합의. 근거 조사는 아래 "사실" 절.

## 목적

에이전트 화면 오른쪽에서 "누가 누구를 지휘하는가"를 트리로 본다. 오케스트레이터 세션, 그것이 띄운 Paseo 하위 에이전트, 각 세션 안의 Claude Code 서브에이전트, (spike 후) workflow.

관측 전용이다. 실행, 팀 레이어, 장부 쓰기는 하지 않는다. 이전 설계의 Q1~Q6(장부, 팀 레이어, team-forge 대체)은 폐기가 아니라 보류.

## 결정

| # | 결정 |
|---|---|
| Q1 | 관측 전용 MVP. 이전 실행 레이어 설계는 보류 |
| Q2 | 진입: `addComposerPillItem` pill(`⎇ N 실행 중`)이 Explorer 패널을 토글. 같은 동작을 Command Center(agent context)에도 둔다 |
| Q3 | 루트 = 연 에이전트의 최상위 조상. 연 에이전트는 강조 |
| Q4 | MVP 층: Paseo 하위 에이전트 + Claude Code 서브에이전트 |
| Q5 | 오른쪽 Explorer에서는 세로 들여쓰기 트리(노드는 카드) |
| Q6 | 카드 기본: 상태, 제목/역할, provider·model, 경과 시간. 펼침: 비용, context %, 턴 수, 마지막 활동. Paseo 노드 클릭 = 그 탭 열기. 서브에이전트 노드 = 설명만 펼침 |
| Q8 | 새 플러그인. paseo-agent-team(MIT)의 `shared/agent-tree.ts`, `shared/subagents.ts` 트리 구성 로직만 출처 표기와 함께 차용 |
| Q9 | hs-dev-band와 별개. id `hs-orc`, 이 폴더 |
| Q10′ | 트리 구조 = Paseo `parentAgentId`(라벨 `paseo.parent-agent-id`) + `agent.provider_subagents.update` 이벤트, 처음 열 때와 재시작 후에는 timeline `sub_agent` 항목으로 보충. jsonl 직접 읽기는 이벤트가 비어 있을 때의 대안 |
| Q11′ | 끝난 노드: 장부 상태 우선(✓pass ✗blocked ⤼skipped), 없으면 Paseo 상태. 흐리게 남기고 한 그룹에서 5개 초과면 `+N 완료`로 접기 |
| Q12 | 부모도 자식도 없는 단독 에이전트면 pill 숨김. Command Center 항목은 유지 |
| Q13′ | workflow spike를 MVP 전에 먼저 |
| Q14′ | 완료 판정 = 실제 orchestrate 1회(session 행 2 + agent 행 1). 하위 세션에서 패널을 열면 3단 트리, 연 노드 강조, 상태/경과 1초 내 갱신, `create_agent` 자식이 부모 밑에 붙음, 노드 ticket 번호가 Progress와 일치. 더해 `tsc --noEmit`, 트리 단위 테스트 |
| Q15 | 장부 덧입히기: 오케스트레이터 노드에 `goal · k/N pass`, 워커 노드에 `[k/N] step`과 `T0n` 칩. worker id로 매칭. 너그럽게 parse, 실패하면 덧입히기만 숨김 |
| Q16 | 작업 목록, 의존, 예상 시간은 그리지 않는다(Progress 패널 담당) |
| Q17 | running 노드가 30분 무활동이면 주황 `⏸ 30분 무활동`. 표시만, 알림 없음 |
| Q18 | 다른 worktree/워크스페이스의 자식도 보이면 `⎇ <branch>` 태그로 표시, 클릭 시 그 워크스페이스로. 완료 판정에서는 제외(미검증 경로) |
| Q19 | `requirements.paseo` = `>=0.21.1` |
| Q20 | UI 문구는 한국어 단일, i18n 없음 |
| Q21 | 로컬 git, 로컬 경로 설치만. remote, push, 배포 없음 |

## 범위 밖

- 작업 목록과 의존 관계(Progress 담당), 알림
- 실행 레이어: 장부 쓰기, 팀, 워커 생성
- 공개 배포, 영어 UI
- Progress 패널로 바로 가는 링크(그런 API가 있는지 확인 전)

## 사실 (2026-12-13 조사)

- `@getpaseo/plugin` 0.21.1: `addAgentPanel({ locations: ["explorer"], minWidth? })`, `workspaceLayout(id).open({ panelId, params: { agentId } }, { placement: { type: "explorer" } })`. 에이전트 헤더 버튼 API는 없다.
- Paseo 자식 링크: `parentAgentId` / 라벨 `paseo.parent-agent-id`. 클라이언트 `useAgents()` 실시간.
- Claude Code 서브에이전트: `paseo.observeEvents(["agent.provider_subagents.update"])`(paseo-agent-team이 사용). 파일로는 `~/.claude/projects/<cwd>/<sessionId>/subagents/agent-<id>.jsonl` + `.meta.json`.
- hs-dev 0.7.2 orchestrate: 장부 `.hs-dev/runs/<YYYYMMDD-HHMM>-<slug>.json`(goal, rows: status pending/running/pass/blocked/skipped, attempts, worker id, check, ticket id). `session` 행 = `mcp__paseo__create_agent`, 행마다 Progress ticket `T01…`. 워커는 자기 에이전트를 띄우지 않는다. schema는 SKILL.md 산문뿐, 버전 필드 없음.
- 참고작: paseo-agent-team(재귀 가로 트리, 서브에이전트 표시, 비용/경과 없음), team-forge(풍부한 카드, 그래프 2단).

## 미검증 (구현 중 확인)

- ~~`create_agent`로 띄운 자식에 `paseo.parent-agent-id` 라벨이 붙는가~~ → 확인(2026-12-13): 7aa5e487의 labels에 `paseo.parent-agent-id: 2f844c38…`, `paseo.parent-server-id` 존재
- 장부 필드 이름은 실제로 흔들린다: eval 장부 12개에서 `worker`/`worker_id`, `n`/`id`가 섞이고 ticket 필드는 없었다. hs-dev 쪽 `schemaVersion`과 키 고정이 필요(별도 작업)
- Claude provider가 `agent.provider_subagents.update`를 실제로 채우는가 → MVP 첫 단계
- 워크스페이스를 넘는 부모 라벨 유지 → Q18, 완료 판정 밖
- run json이 실행 중에도 있는가: 두 번째 spike(`wf_1bf9b841-0cd`)는 sleep이 가드에 막혀 6초 만에 끝나 확인 못 함. 구현은 둘 다 견딘다(record가 있으면 그것, 없으면 journal로 running, journal이 30분 멈추면 무활동 표시)
- `updatedAt`은 긴 turn 중에도 움직인다(672120b5: 08:19:58 → 08:21:28, 같은 turn 안). Q17 무활동 판정 근거
- Agent-tool 서브에이전트의 `subagents/agent-<id>.meta.json`에 `toolUseId`가 있어, 장부의 agentId와 Paseo의 `toolu_…`를 잇는다(server가 표로 돌려줌)
- 0.7.2 장부 확인(T04, `.hs-dev/runs/20261213-1853-t04-fixture.json`): `workerId`(session 행 = Paseo agent id, agent 행 = Agent 도구 agentId), `ticket: "T01"`, `doneWhen`. 패널 트리 로직을 이 실제 데이터로 돌려 3행 모두 매칭(agent 행은 meta.json `toolUseId` 경유), 오케스트레이터 노드 `3/3 pass`
- Q6 "턴 수"는 Paseo snapshot에 없어 표시하지 않는다. 대신 provider가 주는 `sessionMetrics` 행을 펼침에 보인다
## workflow spike 결과 (2026-12-13, run `wf_e97759bf-504`, 에이전트 1개)

Paseo 쪽:
- `paseo logs <agent> --json` timeline에서 `Agent` 호출은 `detail.type: "sub_agent"`로 잡힌다.
- `Workflow` 호출은 `name: "Workflow"`, `detail.type: "unknown"`(input에 script)로만 남고, 그 안의 에이전트는 `sub_agent`로 나오지 않는다.
- `listProviderSubagents`로 직접 확인하려 했으나 daemon이 password를 요구해 멈췄다(인증정보는 찾지 않음). 그래서 provider subagent 목록에 workflow 에이전트가 들어가는지는 미확인.
- protocol의 `workflowRunId`는 GitHub check용이고 Claude workflow 개념은 protocol에 없다.

디스크 쪽(`~/.claude/projects/<cwd-dashed>/<sessionId>/`):
- `workflows/<runId>.json`: `runId, taskId, workflowName, summary, status, startTime, durationMs, agentCount, totalTokens, phases[], workflowProgress[]`. `workflowProgress`의 agent 항목은 `label, phaseTitle, agentId, model, state, startedAt, lastProgressAt, tokens, toolCalls, durationMs, lastToolName`.
- `subagents/workflows/<runId>/journal.jsonl`: `launched`, `started{agentId,label,phase}`, `result{agentId,result,sessionId}`가 실행 중에 줄 단위로 쌓인다.
- `subagents/workflows/<runId>/agent-<id>.meta.json`: `agentType: "workflow-subagent", workflowPhase, inWorkflowRun: true, spawnDepth: 1, model`.
- `workflows/scripts/<name>-<runId>.js`: 스크립트 사본.
- 부모 tool call과의 연결: run json에 `toolUseId`는 없다. `taskId`가 부모 tool_result 본문("Task ID: …")에 있다. 세션 단위로는 폴더 위치만으로 소속이 정해진다.
- 미확인: run json이 실행 중에도 존재하는지(이번엔 끝난 뒤에만 봤다). journal은 실행 중에 쌓인다.

결론: workflow 층은 Paseo 이벤트로는 안 되고, daemon 쪽 server RPC가 `persistence.sessionId`로 세션 폴더를 찾아 파일을 읽어야 한다.

결정(Progress Q1 = A): MVP 트리 다음 단계에서 파일 읽기 RPC로 붙인다. 세션 노드 밑에 workflow 노드(이름, 상태, 에이전트 수, 토큰), 그 밑에 phase별 에이전트(label, model, state, 경과). 실행 중이면 journal 기준 5초 폴링, 끝나면 갱신 중지.

## 순서

1. workflow spike
2. MVP 트리(Paseo 자식 + 서브에이전트), pill, Command Center, 패널
3. 장부 덧입히기, 무활동 표시
4. 실제 orchestrate 1회로 완료 판정
