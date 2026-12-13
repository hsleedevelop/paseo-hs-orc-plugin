import { type PluginAgentPanelProps, useWorkspace } from "@getpaseo/plugin/client";
import { Text, View } from "react-native";
import type { NodeState } from "../shared/tree.ts";

export type PluginTheme = PluginAgentPanelProps["theme"];
export type Navigation = PluginAgentPanelProps["navigation"];

/**
 * Connector color: a neutral mid gray, set apart from the theme's bluish border.
 * Partly transparent so it stays soft on both dark and light panels.
 */
const LINE_GRAY = "rgba(140, 143, 148, 0.6)";

export function lineColor(_theme: PluginTheme): string {
  return LINE_GRAY;
}

export interface Look {
  theme: PluginTheme;
  font: { sm: number; base: number };
}

export function stateLook(state: NodeState, theme: PluginTheme): { icon: string; color: string; label: string } {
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

export function Chip({ text, color, look }: { text: string; color: string; look: Look }) {
  return (
    <View style={{ borderWidth: 1, borderColor: color, borderRadius: 4, paddingHorizontal: 4, marginRight: 4, marginTop: 2 }}>
      <Text style={{ color, fontSize: look.font.sm - 1 }}>{text}</Text>
    </View>
  );
}

export function BranchChip({ workspaceId, look }: { workspaceId: string; look: Look }) {
  const branch = useWorkspace(workspaceId, (workspace) => workspace.branch);
  return <Chip text={`⎇ ${branch ?? "다른 워크스페이스"}`} color={look.theme.colors.foregroundMuted} look={look} />;
}

