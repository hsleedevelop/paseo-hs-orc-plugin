import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef } from "react";
import { Animated, Easing, Pressable, Text, View } from "react-native";
import { formatElapsed, type OrcNode } from "../shared/tree.ts";
import { BranchChip, Chip, type Look, lineColor, type Navigation, stateLook } from "./look.tsx";

/** The running icon, turning. */
function Spinner({ color }: { color: string }) {
  const turn = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(turn, { toValue: 1, duration: 1000, easing: Easing.linear, useNativeDriver: false }));
    loop.start();
    return () => loop.stop();
  }, [turn]);
  return (
    <Animated.View style={{ transform: [{ rotate: turn.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] }) }] }}>
      <Icon name="LoaderCircle" size={14} color={color} />
    </Animated.View>
  );
}

/** Guide line x: under the status icon (row padding 6 + half the 14px icon). */
const GUIDE_X = 13;
const GUIDE_PAD = 8;
/** Tick y within a row: row padding 4 + inner padding 6 + half the 14px icon + 1. */
const TICK_Y = 4 + 6 + 8;

export interface NodeProps {
  node: OrcNode;
  depth: number;
  now: number;
  look: Look;
  navigation: Navigation;
  expanded: ReadonlySet<string>;
  toggle(id: string): void;
  /** Last among its siblings: its guide segment stops at its own tick. */
  last?: boolean;
}

export function NodeRow({ node, depth, now, look, navigation, expanded, toggle, last }: NodeProps) {
  const c = look.theme.colors;
  const status = stateLook(node.state, look.theme);
  const finished = node.state === "done" || node.state === "failed";
  const open = expanded.has(node.id);
  const collapsed = node.children.length > 0 && expanded.has(`collapse:${node.id}`);
  const elapsed = node.startedAt !== null ? formatElapsed(node.startedAt, node.endedAt ?? now) : null;
  const caption = [node.caption, node.model].filter(Boolean).join(" · ");
  const canOpen = node.agentId !== null && !node.current && typeof navigation?.openAgent === "function";
  const onTitle = () => (canOpen ? navigation!.openAgent({ agentId: node.agentId! }) : toggle(node.id));

  return (
    <View>
      {/* This row's piece of the parent's guide line: through its whole subtree when a
          sibling follows, down to its own tick when it is the last child. */}
      {depth ? (
        <View
          style={{
            position: "absolute",
            left: -GUIDE_PAD,
            top: 0,
            ...(last ? { height: TICK_Y + 1 } : { bottom: 0 }),
            width: 1,
            backgroundColor: lineColor(look.theme),
          }}
        />
      ) : null}
      <View style={{ paddingVertical: 4, opacity: finished ? 0.55 : 1 }}>
        {/* Tick from the parent's guide line to this row's status icon. */}
        {depth ? <View style={{ position: "absolute", left: -GUIDE_PAD, top: TICK_Y, width: GUIDE_PAD, height: 1, backgroundColor: lineColor(look.theme) }} /> : null}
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
            {node.state === "running" ? <Spinner color={status.color} /> : <Icon name={status.icon} size={14} color={status.color} />}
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
              // The orchestrate run this agent drove: rows passed, then its goal.
              <View style={{ flexDirection: "row", alignItems: "flex-start", marginTop: 2 }}>
                <Chip
                  text={`orchestrate ${node.ledgerGoal.pass}/${node.ledgerGoal.total} pass`}
                  color={node.ledgerGoal.pass === node.ledgerGoal.total ? c.statusSuccess : c.foregroundMuted}
                  look={look}
                />
                <Text numberOfLines={1} style={{ flex: 1, color: c.foregroundMuted, fontSize: look.font.sm, marginTop: 2 }}>
                  {node.ledgerGoal.goal}
                </Text>
              </View>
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
          {node.children.length ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={collapsed ? `${node.title} 하위 ${node.children.length}개 펼치기` : `${node.title} 하위 접기`}
              onPress={() => toggle(`collapse:${node.id}`)}
              hitSlop={6}
              style={{ marginLeft: 6, paddingTop: 1 }}
            >
              <Text style={{ color: c.foregroundMuted, fontSize: look.font.sm }}>{collapsed ? `+${node.children.length}` : "−"}</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
      {collapsed || !node.children.length ? null : (
        // Children sit under this row's status icon; each draws its own guide segment.
        <View style={{ marginLeft: GUIDE_X, paddingLeft: GUIDE_PAD }}>
          {node.children.map((child, index) => (
            <NodeRow
              key={child.id}
              node={child}
              depth={depth + 1}
              now={now}
              look={look}
              navigation={navigation}
              expanded={expanded}
              toggle={toggle}
              last={index === node.children.length - 1}
            />
          ))}
        </View>
      )}
    </View>
  );
}

