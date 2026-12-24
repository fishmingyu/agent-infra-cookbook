// Tools & Execution plays as a flow figure (flow.mjs `tools`); the page mounts it by the names this module gives it.
import { flowMarkup, mountFlow } from "./flow.mjs";

export const toolsWalkthroughMarkup = () => flowMarkup("tools");
export const mountToolsWalkthrough = (root) => mountFlow(root, "tools");
