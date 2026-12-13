import type { PluginWorkspaceLayout } from "@getpaseo/plugin/client";

export const PANEL_ID = "family";

/** Shows the family panel for `agentId` in the right Explorer. */
export function showPanel(layout: PluginWorkspaceLayout, agentId: string) {
  layout.open({ panelId: PANEL_ID, params: { agentId } }, { placement: { type: "explorer" } });
  layout.explorer.show();
}

/** Hides the Explorer when it already shows this agent's panel, otherwise shows it. */
export function togglePanel(layout: PluginWorkspaceLayout, agentId: string) {
  const state = layout.get();
  const explorer = state.panes.find((pane) => pane.kind === "explorer");
  const tab = state.tabs.find((candidate) => candidate.panelId.endsWith(`/${PANEL_ID}`) && candidate.params.agentId === agentId);
  // On desktop the Explorer is a pane while shown; `explorer.visible` covers the phone overlay.
  const shown = explorer !== undefined || state.explorer.visible;
  // A phone shows the Explorer as an overlay with no explorer pane; its tab is then the focused one.
  const showing = explorer ? explorer.activeTabId === tab?.id : state.explorer.visible && state.focusedTabId === tab?.id;
  if (shown && tab && showing) layout.explorer.hide();
  else showPanel(layout, agentId);
}
