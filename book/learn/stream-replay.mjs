// Streaming plays as a flow figure (flow.mjs `stream`); the page mounts it by the names this module gives it.
import { flowMarkup, mountFlow } from "./flow.mjs";

export const streamReplayMarkup = () => flowMarkup("stream");
export const mountStreamReplay = (root) => mountFlow(root, "stream");
