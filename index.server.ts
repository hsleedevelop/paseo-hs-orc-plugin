import type { PluginServerContext } from "@getpaseo/plugin/server";
import { readExtras } from "./server/extras.ts";
import { extrasRpc } from "./shared/rpc.ts";

export default function contribute(server: PluginServerContext) {
  server.handle(extrasRpc, readExtras);
  return () => {};
}
