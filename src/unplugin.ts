/**
 * Unplugin for userscripts.
 *
 * It's not usable for other bundlers except rolldown, just for plugin convention.
 */

import { createUnplugin, type UnpluginInstance } from "unplugin";
import { unpluginFactory } from "./unplugin_factory.ts";

/** Unplugin instance for userscripts. */
const plugin: UnpluginInstance<void> = createUnplugin(
  unpluginFactory,
);

export default plugin;
