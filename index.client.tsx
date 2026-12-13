import type { PluginClientContext, PluginComposerPillItemProps } from "@getpaseo/plugin/client";
import { ComposerPill } from "@getpaseo/plugin/client/ui";
import { runningCount } from "./shared/tree.ts";
import { setStore, useFamily } from "./client/family.ts";
import { PANEL_ID, showPanel, togglePanel } from "./client/open.ts";
import { FamilyPanel } from "./client/panel.tsx";
import { createStore } from "./client/store.ts";

export default function contribute(client: PluginClientContext) {
  const store = createStore(client.paseo);
  setStore(store);

  function FamilyPill({ agentId, workspaceId }: PluginComposerPillItemProps) {
    // Same query key as the panel, so the pill and the panel share one extras read.
    const { root, hasFamily } = useFamily(agentId, true);
    // Q12: no pill for an agent with no parent and no children.
    if (!root || !hasFamily) return null;
    const running = runningCount(root);
    return (
      <ComposerPill
        icon="Network"
        label={running ? `${running} 실행 중` : "지휘 관계"}
        title="지휘 관계 패널 열기/닫기"
        onPress={() => togglePanel(client.workspaceLayout(workspaceId), agentId)}
      />
    );
  }

  const removers = [
    client.addAgentPanel({ id: PANEL_ID, title: "지휘 관계", icon: "Network", locations: ["explorer", "workspace"], minWidth: 300, Component: FamilyPanel }),
    client.addComposerPillItem({ id: "family-pill", title: "지휘 관계", Component: FamilyPill }),
    client.addCommandCenterItem({
      id: "open-family",
      title: "지휘 관계 패널 열기",
      icon: "Network",
      context: "agent",
      onSelect({ workspaceLayout, agent }) {
        showPanel(workspaceLayout, agent.id);
      },
    }),
  ];
  return () => {
    for (const remove of removers) remove();
    setStore(null);
    store.dispose();
  };
}
