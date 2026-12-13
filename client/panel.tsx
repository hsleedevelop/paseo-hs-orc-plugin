import { type PluginAgentPanelProps, useWorkspace } from "@getpaseo/plugin/client";

type PluginTheme = PluginAgentPanelProps["theme"];
import { Icon, Loading, ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { formatElapsed, type NodeState, type OrcNode } from "../shared/tree.ts";
import { useFamily } from "./family.ts";

type Navigation = PluginAgentPanelProps["navigation"];
const INDENT = 14;

interface Look {
  theme: PluginTheme;
  font: { sm: number; base: number };
}

function stateLook(state: NodeState, theme: PluginTheme): { icon: string; color: string; label: string } {
  const c = theme.colors;
  switch (state) {
    case "running":
      return { icon: "LoaderCircle", color: c.accent, label: "실행 중" };
    case "question":
      return { icon: "MessageCircleQuestion", color: c.statusWarning, label: "응답 대기" };
    case "error":
      return { icon: "CircleAlert", color: c.statusDanger, label: "오류" };
    case "failed":
      return { icon: "CircleX", color: c.statusDanger, label: "실패" };
    case "done":
      return { icon: "CircleCheck", color: c.statusSuccess, label: "완료" };
    default:
      return { icon: "Circle", color: c.foregroundMuted, label: "대기" };
  }
}

function Chip({ text, color, look }: { text: string; color: string; look: Look }) {
  return (
    <View style={{ borderWidth: 1, borderColor: color, borderRadius: 4, paddingHorizontal: 4, marginRight: 4, marginTop: 2 }}>
      <Text style={{ color, fontSize: look.font.sm - 1 }}>{text}</Text>
    </View>
  );
}

function BranchChip({ workspaceId, look }: { workspaceId: string; look: Look }) {
  const branch = useWorkspace(workspaceId, (workspace) => workspace.branch);
  return <Chip text={`⎇ ${branch ?? "다른 워크스페이스"}`} color={look.theme.colors.foregroundMuted} look={look} />;
}

interface NodeProps {
  node: OrcNode;
  depth: number;
  now: number;
  look: Look;
  navigation: Navigation;
  expanded: ReadonlySet<string>;
  toggle(id: string): void;
}

function NodeRow({ node, depth, now, look, navigation, expanded, toggle }: NodeProps) {
  const c = look.theme.colors;
  const status = stateLook(node.state, look.theme);
  const finished = node.state === "done" || node.state === "failed";
  const open = expanded.has(node.id);
  const foldOpen = expanded.has(`fold:${node.id}`);
  const elapsed = node.startedAt !== null ? formatElapsed(node.startedAt, node.endedAt ?? now) : null;
  const caption = [node.caption, node.model].filter(Boolean).join(" · ");
  const canOpen = node.agentId !== null && !node.current && typeof navigation?.openAgent === "function";
  const onTitle = () => (canOpen ? navigation!.openAgent({ agentId: node.agentId! }) : toggle(node.id));

  return (
    <View>
      <View
        style={{
          marginLeft: depth * INDENT,
          paddingLeft: depth ? 8 : 0,
          borderLeftWidth: depth ? 1 : 0,
          borderLeftColor: c.border,
          paddingVertical: 4,
          opacity: finished ? 0.55 : 1,
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "flex-start",
            padding: 6,
            borderRadius: 6,
            backgroundColor: node.current ? c.surface2 : "transparent",
            borderWidth: node.current ? 1 : 0,
            borderColor: c.accent,
          }}
        >
          <Pressable accessibilityRole="button" accessibilityLabel={`${node.title} 세부 정보`} onPress={() => toggle(node.id)} style={{ paddingTop: 2, paddingRight: 6 }}>
            <Icon name={status.icon} size={14} color={status.color} />
          </Pressable>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Pressable accessibilityRole="button" accessibilityLabel={canOpen ? `${node.title} 열기` : node.title} onPress={onTitle}>
              <Text numberOfLines={2} style={{ color: c.foreground, fontSize: look.font.base, fontWeight: node.current || node.kind === "workflow" ? "600" : "400" }}>
                {node.kind === "workflow" ? "⚙ " : ""}
                {node.title}
              </Text>
            </Pressable>
            {caption ? (
              <Text numberOfLines={1} style={{ color: c.foregroundMuted, fontSize: look.font.sm }}>
                {caption}
              </Text>
            ) : null}
            <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
              {node.ledger ? <Chip text={`[${node.ledger.index}/${node.ledger.total}] ${node.ledger.step}`} color={c.foregroundMuted} look={look} /> : null}
              {node.ledger?.ticket ? <Chip text={node.ledger.ticket} color={c.accent} look={look} /> : null}
              {node.stale ? <Chip text="⏸ 30분 무활동" color={c.statusWarning} look={look} /> : null}
              {node.otherWorkspace && node.workspaceId ? <BranchChip workspaceId={node.workspaceId} look={look} /> : null}
            </View>
            {node.ledgerGoal ? (
              <Text numberOfLines={2} style={{ color: c.foregroundMuted, fontSize: look.font.sm, marginTop: 2 }}>
                {`${node.ledgerGoal.goal} · ${node.ledgerGoal.pass}/${node.ledgerGoal.total} pass`}
              </Text>
            ) : null}
            {open ? (
              <View style={{ marginTop: 4 }}>
                <Text style={{ color: status.color, fontSize: look.font.sm }}>{status.label}</Text>
                {node.details.map((detail) => (
                  <Text key={detail.label} style={{ color: c.foregroundMuted, fontSize: look.font.sm }}>
                    {`${detail.label}: ${detail.value}`}
                  </Text>
                ))}
                {node.lastActivityAt !== null ? (
                  <Text style={{ color: c.foregroundMuted, fontSize: look.font.sm }}>{`마지막 활동: ${formatElapsed(node.lastActivityAt, now)} 전`}</Text>
                ) : null}
                {node.agentId === null && node.kind === "subagent" ? (
                  <Text style={{ color: c.foregroundMuted, fontSize: look.font.sm }}>서브에이전트는 탭으로 열 수 없습니다</Text>
                ) : null}
              </View>
            ) : null}
          </View>
          {elapsed ? <Text style={{ color: c.foregroundMuted, fontSize: look.font.sm, marginLeft: 6, paddingTop: 2 }}>{elapsed}</Text> : null}
        </View>
      </View>
      {node.children.map((child) => (
        <NodeRow key={child.id} node={child} depth={depth + 1} now={now} look={look} navigation={navigation} expanded={expanded} toggle={toggle} />
      ))}
      {node.folded.length ? (
        <View style={{ marginLeft: (depth + 1) * INDENT, paddingLeft: 8, borderLeftWidth: 1, borderLeftColor: c.border }}>
          <Pressable accessibilityRole="button" onPress={() => toggle(`fold:${node.id}`)} style={{ paddingVertical: 4 }}>
            <Text style={{ color: c.foregroundMuted, fontSize: look.font.sm }}>{foldOpen ? `완료 ${node.folded.length}개 접기` : `+${node.folded.length} 완료`}</Text>
          </Pressable>
        </View>
      ) : null}
      {foldOpen
        ? node.folded.map((child) => (
            <NodeRow key={child.id} node={child} depth={depth + 1} now={now} look={look} navigation={navigation} expanded={expanded} toggle={toggle} />
          ))
        : null}
    </View>
  );
}

export function FamilyPanel({ params, theme, layout, navigation, tab }: PluginAgentPanelProps) {
  const { loaded, error, root, now } = useFamily(params.agentId, true);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const { setTitle } = tab;
  const look = useMemo<Look>(() => ({ theme, font: { sm: theme.fontSize?.sm ?? 12, base: theme.fontSize?.base ?? 14 } }), [theme]);
  useEffect(() => {
    setTitle(root ? `지휘 관계 · ${root.title}` : null);
  }, [root?.title, setTitle]);
  const toggle = (id: string) =>
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  if (!loaded) return <Loading />;
  const c = theme.colors;
  return (
    <View style={{ flex: 1, minHeight: 0, backgroundColor: c.surface0 }}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: layout.compact ? 10 : 12 }}>
        {error ? (
          <Text style={{ color: c.statusDanger, fontSize: look.font.sm, marginBottom: 8 }}>{`에이전트 목록을 읽지 못했습니다: ${error}`}</Text>
        ) : null}
        {root ? (
          root.children.length || root.folded.length ? (
            <NodeRow node={root} depth={0} now={now} look={look} navigation={navigation} expanded={expanded} toggle={toggle} />
          ) : (
            <Text style={{ color: c.foregroundMuted, fontSize: look.font.base }}>이 에이전트에는 하위 작업도 상위 에이전트도 없습니다.</Text>
          )
        ) : (
          <Text style={{ color: c.foregroundMuted, fontSize: look.font.base }}>이 에이전트를 찾지 못했습니다.</Text>
        )}
      </ScrollView>
    </View>
  );
}
