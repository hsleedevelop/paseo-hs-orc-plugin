import type { PluginAgentPanelProps } from "@getpaseo/plugin/client";
import { Loading, ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { walk } from "../shared/tree.ts";
import { useFamily } from "./family.ts";
import { GraphView, horizontalWidth } from "./graph.tsx";
import { NodeRow } from "./list.tsx";
import type { Look } from "./look.tsx";

type ViewMode = "list" | "graph";
const MODES: { mode: ViewMode; label: string }[] = [
  { mode: "list", label: "List" },
  { mode: "graph", label: "Graph" },
];

/** The view mode lives in the tab's persisted state, so it survives reloads. */
function modeOf(state: unknown): ViewMode {
  return state && typeof state === "object" && (state as Record<string, unknown>).view === "graph" ? "graph" : "list";
}

export function FamilyPanel({ params, theme, layout, navigation, tab }: PluginAgentPanelProps) {
  const { loaded, error, root, now } = useFamily(params.agentId, true);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [width, setWidth] = useState(0);
  // The highlighted graph card; starts on this panel's own agent.
  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => setSelected(null), [params.agentId]);
  const { setTitle, setState } = tab;
  const mode = modeOf(tab.state);
  const look = useMemo<Look>(() => ({ theme, font: { sm: theme.fontSize?.sm ?? 12, base: theme.fontSize?.base ?? 14 } }), [theme]);
  useEffect(() => {
    setTitle(root ? `hs-orc · ${root.title}` : null);
  }, [root?.title, setTitle]);
  const toggle = (id: string) =>
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // Collapse keys are `collapse:<id>`; other keys (open details) are left alone.
  // The top card always stays open, so its children stay visible.
  const collapseAll = () => {
    if (!root) return;
    const keys: string[] = [];
    walk(root, (node) => {
      if (node !== root && node.children.length) keys.push(`collapse:${node.id}`);
    });
    setExpanded((previous) => new Set([...[...previous].filter((key) => !key.startsWith("collapse:")), ...keys]));
  };
  const expandAll = () => setExpanded((previous) => new Set([...previous].filter((key) => !key.startsWith("collapse:"))));

  if (!loaded) return <Loading />;
  const c = theme.colors;
  const pad = layout.compact ? 10 : 12;
  // Left-to-right when the panel is wide enough for every level, otherwise top-down.
  const orientation = root && width - pad * 2 >= horizontalWidth(root, expanded) ? "horizontal" : "vertical";
  const hasTree = root !== null && root.children.length > 0;

  return (
    <View style={{ flex: 1, minHeight: 0, backgroundColor: c.surface0 }} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", paddingHorizontal: pad, paddingTop: pad, gap: 6 }}>
        {MODES.map(({ mode: value, label }) => {
          const active = value === mode;
          return (
            <Pressable
              key={value}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => setState({ view: value })}
              style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 6, borderWidth: 1, borderColor: active ? c.accent : c.border, backgroundColor: active ? c.surface2 : "transparent" }}
            >
              <Text style={{ color: active ? c.foreground : c.foregroundMuted, fontSize: look.font.sm }}>{label}</Text>
            </Pressable>
          );
        })}
        {mode === "graph" && hasTree ? (
          <Text style={{ color: c.foregroundMuted, fontSize: look.font.sm, alignSelf: "center", marginLeft: 4 }}>{orientation === "horizontal" ? "Left → Right" : "Top → Down"}</Text>
        ) : null}
        {hasTree ? (
          <View style={{ flexDirection: "row", gap: 6, marginLeft: "auto" }}>
            {[
              { label: "Collapse all", onPress: collapseAll },
              { label: "Expand all", onPress: expandAll },
            ].map(({ label, onPress }) => (
              <Pressable
                key={label}
                accessibilityRole="button"
                onPress={onPress}
                style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, borderWidth: 1, borderColor: c.border }}
              >
                <Text style={{ color: c.foregroundMuted, fontSize: look.font.sm - 1 }}>{label}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </View>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: pad }}>
        {error ? <Text style={{ color: c.statusDanger, fontSize: look.font.sm, marginBottom: 8 }}>{`에이전트 목록을 읽지 못했습니다: ${error}`}</Text> : null}
        {!root ? (
          <Text style={{ color: c.foregroundMuted, fontSize: look.font.base }}>이 에이전트를 찾지 못했습니다.</Text>
        ) : !hasTree ? (
          <Text style={{ color: c.foregroundMuted, fontSize: look.font.base }}>이 에이전트에는 하위 작업도 상위 에이전트도 없습니다.</Text>
        ) : mode === "graph" ? (
          <GraphView
            node={root}
            now={now}
            look={look}
            navigation={navigation}
            expanded={expanded}
            toggle={toggle}
            orientation={orientation}
            selectedId={selected ?? params.agentId}
            onSelect={setSelected}
          />
        ) : (
          <NodeRow node={root} depth={0} now={now} look={look} navigation={navigation} expanded={expanded} toggle={toggle} />
        )}
      </ScrollView>
    </View>
  );
}
