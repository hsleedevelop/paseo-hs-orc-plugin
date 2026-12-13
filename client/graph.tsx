import { Icon, ProviderIcon } from "@getpaseo/plugin/client/ui";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Animated, Easing, Platform, Pressable, Text, View } from "react-native";
import { formatElapsed, type OrcNode, walk } from "../shared/tree.ts";
import { type Look, lineColor, type Navigation } from "./look.tsx";

// Left-to-right: cards in columns joined by elbow connectors, after the
// paseo-agent-team dashboard (MIT, see NOTICE.md). Top-down: the same cards as an
// indented tree, so a narrow Explorer never has to scroll sideways.
// Connectors are drawn in an overlay from each child slice's measured offset.

export const CARD_W = 176;
export const CARD_H = 62;
/** Left-to-right: stub (GAP / 2) plus branch (GAP / 2) between a card and its children. */
const GAP = 40;
/** Top-down: how far children sit right of their parent, and where the spine runs. */
const INDENT = 26;
const SPINE_X = 12;
const SIB = 8;
/** Top-down sibling gap: the collapse knob hangs 9px below its card, so 8px would touch the next one. */
const SIB_V = 16;
const DASH = 4;
const DASH_GAP = 3;
const STEP = DASH + DASH_GAP;

export type Orientation = "horizontal" | "vertical";

/** One looping 0→1 value drives every dash, packet and pulse, so they stay in step. */
const Flow = createContext<Animated.Value | null>(null);
/** A 0→1 loop that walks the dotted border of selected and running cards one dot-step. */
const March = createContext<Animated.Value | null>(null);
const RADIUS = 10;
/**
 * Dot pitch along the border, and dot size. Every dot is a JS-driven view, so
 * phones get half as many to keep frames steady.
 */
const DOT_STEP = Platform.OS === "web" ? 6 : 12;
const DOT = 1.6;

/** Point at distance `d` along the rounded card outline, clockwise from the top-left straight edge. */
function outlinePoint(d: number, w: number, h: number, r: number): { x: number; y: number } {
  const top = w - 2 * r;
  const side = h - 2 * r;
  const arc = (Math.PI * r) / 2;
  const total = 2 * (top + side) + 4 * arc;
  let t = ((d % total) + total) % total;
  const corner = (cx: number, cy: number, from: number, along: number) => {
    const angle = from + (along / arc) * (Math.PI / 2);
    return { x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle) };
  };
  if (t < top) return { x: r + t, y: 0 };
  if ((t -= top) < arc) return corner(w - r, r, -Math.PI / 2, t);
  if ((t -= arc) < side) return { x: w, y: r + t };
  if ((t -= side) < arc) return corner(w - r, h - r, 0, t);
  if ((t -= arc) < top) return { x: w - r - t, y: h };
  if ((t -= top) < arc) return corner(r, h - r, Math.PI / 2, t);
  if ((t -= arc) < side) return { x: 0, y: h - r - t };
  return corner(r, r, Math.PI, t - side);
}

const OUTLINE = 2 * (CARD_W - 2 * RADIUS) + 2 * (CARD_H - 2 * RADIUS) + 2 * Math.PI * RADIUS;
const DOT_COUNT = Math.floor(OUTLINE / DOT_STEP);
/** Each dot's three samples over one step, so a dot rounding a corner follows the arc. */
const DOT_PATHS = Array.from({ length: DOT_COUNT }, (_, i) => {
  const d = (i * OUTLINE) / DOT_COUNT;
  const pitch = OUTLINE / DOT_COUNT;
  return [0, 0.5, 1].map((f) => outlinePoint(d + f * pitch, CARD_W, CARD_H, RADIUS));
});

/** A thin dotted border whose dots keep circling the card. */
function MarchingBorder({ color }: { color: string }) {
  const march = useContext(March);
  return (
    <View pointerEvents="none" style={{ position: "absolute", left: 0, top: 0, width: CARD_W, height: CARD_H }}>
      {DOT_PATHS.map((path, i) => (
        <Animated.View
          key={i}
          style={{
            position: "absolute",
            left: -DOT / 2,
            top: -DOT / 2,
            width: DOT,
            height: DOT,
            borderRadius: DOT / 2,
            backgroundColor: color,
            transform: march
              ? [
                  { translateX: march.interpolate({ inputRange: [0, 0.5, 1], outputRange: path.map((p) => p.x) }) },
                  { translateY: march.interpolate({ inputRange: [0, 0.5, 1], outputRange: path.map((p) => p.y) }) },
                ]
              : [{ translateX: path[0]!.x }, { translateY: path[0]!.y }],
          }}
        />
      ))}
    </View>
  );
}

interface GraphProps {
  node: OrcNode;
  now: number;
  look: Look;
  navigation: Navigation;
  expanded: ReadonlySet<string>;
  toggle(id: string): void;
  orientation: Orientation;
  /** The highlighted card; the first press selects, a second press opens the agent. */
  selectedId: string;
  onSelect(id: string): void;
}

const isLive = (node: OrcNode) => node.state === "running" || node.state === "question";
const liveColor = (look: Look) => look.theme.colors.statusWarning;

/** A parent's subtree is hidden while `collapse:<id>` is in the toggle set. */
const collapseKey = (node: OrcNode) => `collapse:${node.id}`;

function shownChildren(node: OrcNode, expanded: ReadonlySet<string>): OrcNode[] {
  return expanded.has(collapseKey(node)) ? [] : node.children;
}

/** The +/- knob on a parent card, where its connector leaves. */
function CollapseKnob({ node, collapsed, horizontal, look, onPress }: { node: OrcNode; collapsed: boolean; horizontal: boolean; look: Look; onPress(): void }) {
  const c = look.theme.colors;
  const size = 18;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={collapsed ? `${node.title} 하위 ${node.children.length}개 펼치기` : `${node.title} 하위 접기`}
      onPress={onPress}
      hitSlop={6}
      style={{
        position: "absolute",
        left: (horizontal ? CARD_W : SPINE_X) - size / 2,
        top: (horizontal ? CARD_H / 2 : CARD_H) - size / 2,
        minWidth: size,
        height: size,
        paddingHorizontal: collapsed ? 4 : 0,
        borderRadius: size / 2,
        borderWidth: 1,
        borderColor: c.foregroundMuted,
        backgroundColor: c.surface2,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {collapsed ? (
        <Text style={{ color: c.foreground, fontSize: 10, lineHeight: 12, fontWeight: "600" }}>{`+${node.children.length}`}</Text>
      ) : (
        <Icon name="Minus" size={11} color={c.foreground} />
      )}
    </Pressable>
  );
}

function kindLabel(node: OrcNode, isRoot: boolean): string {
  switch (node.kind) {
    case "subagent":
      return `SUB-AGENT${node.caption ? ` · ${node.caption}` : ""}`;
    case "workflow":
      return "WORKFLOW";
    case "workflow-agent":
      return node.caption ? `WF · ${node.caption}` : "WF AGENT";
    default:
      if (node.ledgerGoal || (isRoot && node.children.length)) return "ORCHESTRATOR";
      return node.ledger ? "SESSION" : "AGENT";
  }
}

function Pill({ text, color, border, look }: { text: string; color: string; border?: boolean; look: Look }) {
  const c = look.theme.colors;
  return (
    <View style={{ paddingHorizontal: 4, borderRadius: 4, marginRight: 3, backgroundColor: border ? "transparent" : c.surface2, borderWidth: border ? 1 : 0, borderColor: color }}>
      <Text numberOfLines={1} style={{ color, fontSize: look.font.sm - 3 }}>
        {text}
      </Text>
    </View>
  );
}

function StatusMark({ node, look }: { node: OrcNode; look: Look }) {
  const flow = useContext(Flow);
  const c = look.theme.colors;
  if (node.state === "running" && flow) {
    const opacity = flow.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0.35, 1, 0.35] });
    return <Animated.View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: liveColor(look), opacity }} />;
  }
  if (node.state === "question") return <Icon name="MessageCircleQuestion" size={12} color={c.statusWarning} />;
  if (node.state === "done") return <Icon name="CircleCheck" size={12} color={c.statusSuccess} />;
  if (node.state === "failed" || node.state === "error") return <Icon name="CircleX" size={12} color={c.statusDanger} />;
  return <View style={{ width: 7, height: 7, borderRadius: 4, borderWidth: 1, borderColor: c.foregroundMuted }} />;
}

function Card({
  node,
  now,
  look,
  navigation,
  isRoot,
  selected,
  onSelect,
}: {
  node: OrcNode;
  now: number;
  look: Look;
  navigation: Navigation;
  isRoot: boolean;
  selected: boolean;
  onSelect(id: string): void;
}) {
  const c = look.theme.colors;
  const [hover, setHover] = useState(false);
  const appear = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(appear, { toValue: 1, duration: 220, easing: Easing.out(Easing.quad), useNativeDriver: false }).start();
  }, [appear]);
  const finished = node.state === "done" || node.state === "failed";
  const live = isLive(node);
  const elapsed = node.startedAt !== null ? formatElapsed(node.startedAt, node.endedAt ?? now) : null;
  // The panel's own agent opens too: its chat may be behind another tab.
  const canOpen = node.agentId !== null && typeof navigation?.openAgent === "function";
  const press = () => (selected && canOpen ? navigation!.openAgent({ agentId: node.agentId! }) : onSelect(node.id));
  // Only an active card gets the moving dotted border (blue when it is also selected).
  // An inactive card has a solid border, blue when selected.
  const glow = live ? (selected ? c.accent : liveColor(look)) : null;
  const sub = node.ledgerGoal ? `orchestrate ${node.ledgerGoal.pass}/${node.ledgerGoal.total} pass · ${node.ledgerGoal.goal}` : null;
  return (
    <Animated.View
      style={{
        opacity: appear.interpolate({ inputRange: [0, 1], outputRange: [0, finished ? 0.6 : 1] }),
        transform: [{ translateY: appear.interpolate({ inputRange: [0, 1], outputRange: [4, 0] }) }],
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected }}
        accessibilityLabel={selected && canOpen ? `${node.title} 열기` : `${node.title} 선택`}
        onPress={press}
        onHoverIn={() => setHover(true)}
        onHoverOut={() => setHover(false)}
        style={({ pressed }) => ({
          width: CARD_W,
          height: CARD_H,
          flexDirection: "row",
          padding: 7,
          borderRadius: RADIUS,
          borderWidth: selected && !glow ? 1.5 : 1,
          // An active card swaps its solid border for the dotted one.
          borderColor: glow ? "transparent" : selected ? c.accent : hover ? c.foregroundMuted : c.border,
          backgroundColor: c.surface2,
          overflow: "hidden",
          transform: [{ scale: pressed ? 0.97 : 1 }],
        })}
      >
        <View style={{ width: 22, height: 22, borderRadius: 6, backgroundColor: c.surface1, alignItems: "center", justifyContent: "center", marginRight: 7 }}>
          {node.kind === "workflow" ? (
            <Icon name="Workflow" size={13} color={c.foregroundMuted} />
          ) : node.provider ? (
            <ProviderIcon provider={node.provider} size={13} />
          ) : (
            <Icon name="Bot" size={13} color={c.foregroundMuted} />
          )}
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            {/* The agent this panel belongs to (the open tab). */}
            {node.current ? <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: c.accent, marginRight: 4 }} /> : null}
            <Text numberOfLines={1} style={{ flex: 1, color: c.foregroundMuted, fontSize: look.font.sm - 4, letterSpacing: 0.7 }}>
              {kindLabel(node, isRoot)}
            </Text>
            {elapsed ? <Text style={{ color: c.foregroundMuted, fontSize: look.font.sm - 4, marginRight: 4 }}>{elapsed}</Text> : null}
            {/* A selected card that can open says so; press again to open it. */}
            {selected && canOpen ? (
              <View style={{ marginRight: 4 }}>
                <Icon name="ExternalLink" size={11} color={c.accent} />
              </View>
            ) : null}
            <StatusMark node={node} look={look} />
          </View>
          <Text numberOfLines={1} style={{ color: c.foreground, fontSize: look.font.sm, fontWeight: "600", marginTop: 1 }}>
            {node.title}
          </Text>
          {sub ? (
            <Text numberOfLines={1} style={{ color: c.foregroundMuted, fontSize: look.font.sm - 3, marginTop: 2 }}>
              {sub}
            </Text>
          ) : (
            <View style={{ flexDirection: "row", overflow: "hidden", marginTop: 3 }}>
              {node.ledger ? <Pill text={`${node.ledger.index}/${node.ledger.total}`} color={c.foregroundMuted} look={look} /> : null}
              {node.ledger?.ticket ? <Pill text={node.ledger.ticket} color={c.accent} border look={look} /> : null}
              {node.stale ? <Pill text="⏸ 30분" color={c.statusWarning} border look={look} /> : null}
              {node.otherWorkspace ? <Pill text="⎇" color={c.foregroundMuted} border look={look} /> : null}
              {node.model ? <Pill text={node.model} color={c.foregroundMuted} look={look} /> : null}
              {node.mode ? <Pill text={node.mode} color={c.statusSuccess} border look={look} /> : null}
            </View>
          )}
        </View>
      </Pressable>
      {glow ? <MarchingBorder color={glow} /> : null}
    </Animated.View>
  );
}

const hLine = (x1: number, x2: number, y: number, color: string, key?: string) => (
  <View key={key} style={{ position: "absolute", left: x1, top: y, width: Math.max(0, x2 - x1), height: 1, backgroundColor: color }} />
);
const vLine = (x: number, y1: number, y2: number, color: string, key?: string) => (
  <View key={key} style={{ position: "absolute", left: x, top: y1, width: 1, height: Math.max(0, y2 - y1), backgroundColor: color }} />
);

/** Dashes sliding along a straight segment (adapted from paseo-agent-team `Dashes`). */
function Dashes({ x, y, length, vertical, color }: { x: number; y: number; length: number; vertical: boolean; color: string }) {
  const flow = useContext(Flow);
  if (!flow || length < 1) return null;
  const offset = flow.interpolate({ inputRange: [0, 1], outputRange: [0, STEP] });
  return (
    <View
      pointerEvents="none"
      style={{ position: "absolute", left: vertical ? x - 0.5 : x, top: vertical ? y : y - 0.5, width: vertical ? 2 : length, height: vertical ? length : 2, overflow: "hidden" }}
    >
      <Animated.View
        style={{
          position: "absolute",
          flexDirection: vertical ? "column" : "row",
          left: vertical ? 0 : -STEP,
          top: vertical ? -STEP : 0,
          transform: [vertical ? { translateY: offset } : { translateX: offset }],
        }}
      >
        {Array.from({ length: Math.ceil(length / STEP) + 2 }, (_, i) => (
          <View
            key={i}
            style={{ width: vertical ? 2 : DASH, height: vertical ? DASH : 2, marginRight: vertical ? 0 : DASH_GAP, marginBottom: vertical ? DASH_GAP : 0, backgroundColor: color }}
          />
        ))}
      </Animated.View>
    </View>
  );
}

/** A dot that travels the elbow from the parent to a running child, once per loop. */
function Packet({ points, look }: { points: { x: number; y: number }[]; look: Look }) {
  const flow = useContext(Flow);
  const path = points.filter((p, i) => i === 0 || p.x !== points[i - 1]!.x || p.y !== points[i - 1]!.y);
  if (!flow || path.length < 2) return null;
  const lengths = path.slice(1).map((p, i) => Math.abs(p.x - path[i]!.x) + Math.abs(p.y - path[i]!.y));
  const total = lengths.reduce((a, b) => a + b, 0);
  let run = 0;
  const input = [0, ...lengths.map((length) => (run += length) / total)];
  const size = 6;
  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: "absolute",
        left: -size / 2,
        top: -size / 2,
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: look.theme.colors.foreground,
        shadowColor: liveColor(look),
        shadowOpacity: 1,
        shadowRadius: 4,
        shadowOffset: { width: 0, height: 0 },
        opacity: flow.interpolate({ inputRange: [0, 0.08, 0.9, 1], outputRange: [0, 1, 1, 0] }),
        transform: [
          { translateX: flow.interpolate({ inputRange: input, outputRange: path.map((p) => p.x) }) },
          { translateY: flow.interpolate({ inputRange: input, outputRange: path.map((p) => p.y) }) },
        ],
      }}
    />
  );
}

function Subtree(props: GraphProps & { isRoot: boolean }) {
  const { node, look, expanded, toggle, orientation } = props;
  const c = look.theme.colors;
  const horizontal = orientation === "horizontal";
  const items = shownChildren(node, expanded).map((child) => ({ key: child.id, node: child }));
  const collapsed = node.children.length > 0 && items.length === 0;
  // Slice heights, not positions: on web, onLayout fires on a size change only, so a
  // slice pushed up or down by a sibling never reports its new y. Summing heights
  // in order keeps every branch on its card.
  const [heights, setHeights] = useState<Record<string, number>>({});
  // Where the connector leaves the parent, where the spine runs, and where branches end.
  const start = horizontal ? { x: 0, y: CARD_H / 2 } : { x: SPINE_X, y: 0 };
  const spineX = horizontal ? GAP / 2 : SPINE_X;
  const endX = horizontal ? GAP : INDENT;
  const centers: { item: (typeof items)[number]; y: number }[] = [];
  let top = 0;
  for (const item of items) {
    const height = heights[item.key];
    if (height === undefined) break; // Later slices wait until this one is measured.
    centers.push({ item, y: top + (horizontal ? 0 : SIB_V) + CARD_H / 2 });
    top += height;
  }
  const maxY = centers.length ? Math.max(...centers.map((center) => center.y)) : start.y;

  return (
    <View style={{ flexDirection: horizontal ? "row" : "column", alignItems: "flex-start" }}>
      <View>
        <Card
          node={node}
          now={props.now}
          look={look}
          navigation={props.navigation}
          isRoot={props.isRoot}
          selected={props.selectedId === node.id}
          onSelect={props.onSelect}
        />
        {node.children.length ? (
          <CollapseKnob node={node} collapsed={collapsed} horizontal={horizontal} look={look} onPress={() => toggle(collapseKey(node))} />
        ) : null}
      </View>
      {items.length ? (
        <View style={{ paddingLeft: endX }}>
          <View pointerEvents="none" style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: endX }}>
            {horizontal ? hLine(start.x, spineX, start.y, lineColor(look.theme)) : null}
            {vLine(spineX, start.y, maxY, lineColor(look.theme))}
            {centers.map(({ item, y }) => {
              const color = item.node.id === props.selectedId ? c.accent : lineColor(look.theme);
              return hLine(spineX, endX, y, color, `b:${item.key}`);
            })}
            {centers.length > 1 || horizontal ? (
              <View style={{ position: "absolute", left: spineX - 2.5, top: start.y - 2.5, width: 5, height: 5, borderRadius: 3, backgroundColor: c.foregroundMuted }} />
            ) : null}
            {centers
              .filter(({ item }) => isLive(item.node))
              .map(({ item, y }) => (
                <View key={`live:${item.key}`} style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0 }}>
                  {horizontal ? <Dashes x={start.x} y={start.y} length={spineX - start.x} vertical={false} color={liveColor(look)} /> : null}
                  <Dashes x={spineX} y={start.y} length={y - start.y} vertical color={liveColor(look)} />
                  <Dashes x={spineX} y={y} length={endX - spineX} vertical={false} color={liveColor(look)} />
                  <Packet points={[start, { x: spineX, y: start.y }, { x: spineX, y }, { x: endX, y }]} look={look} />
                </View>
              ))}
          </View>
          {items.map((item, index) => (
            <View
              key={item.key}
              onLayout={(event) => {
                const height = event.nativeEvent.layout.height;
                setHeights((previous) => (previous[item.key] === height ? previous : { ...previous, [item.key]: height }));
              }}
              style={horizontal ? (index < items.length - 1 ? { paddingBottom: SIB } : undefined) : { paddingTop: SIB_V }}
            >
              <Subtree {...props} node={item.node} isRoot={false} />
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

export function GraphView(props: GraphProps) {
  const flow = useRef(new Animated.Value(0)).current;
  const march = useRef(new Animated.Value(0)).current;
  const anyLive = useMemo(() => {
    let live = false;
    walk(props.node, (node) => {
      if (isLive(node)) live = true;
    });
    return live;
  }, [props.node]);
  useEffect(() => {
    // Dotted borders exist only on active cards, so the loop runs only while one is.
    if (!anyLive) return;
    // One dot-step per loop; linear, so the dots glide around without pausing.
    const loop = Animated.loop(Animated.timing(march, { toValue: 1, duration: 260, easing: Easing.linear, useNativeDriver: false }));
    loop.start();
    return () => loop.stop();
  }, [anyLive, march]);
  useEffect(() => {
    if (!anyLive) return;
    const loop = Animated.loop(Animated.timing(flow, { toValue: 1, duration: 1100, easing: Easing.linear, useNativeDriver: false }));
    loop.start();
    return () => {
      loop.stop();
      flow.setValue(0);
    };
  }, [anyLive, flow]);
  return (
    <Flow.Provider value={flow}>
      <March.Provider value={march}>
        <Subtree {...props} isRoot />
      </March.Provider>
    </Flow.Provider>
  );
}

/** Width a left-to-right layout needs: one card plus one gap per level. */
export function horizontalWidth(root: OrcNode, expanded: ReadonlySet<string>): number {
  const levels = (node: OrcNode): number => {
    const kids = shownChildren(node, expanded);
    return 1 + (kids.length ? Math.max(...kids.map(levels)) : 0);
  };
  const count = levels(root);
  return count * CARD_W + (count - 1) * GAP;
}
