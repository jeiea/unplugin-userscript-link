/**
 * Rolldown plugin for userscripts. See readme for details.
 */

import type { RolldownPluginOption } from "rolldown";
import { createRolldownPlugin } from "unplugin";
import { unpluginFactory } from "./unplugin_factory.ts";

/** Rolldown plugin for userscripts. */
const plugin: () => RolldownPluginOption = createRolldownPlugin(
  unpluginFactory,
);

export default plugin;
