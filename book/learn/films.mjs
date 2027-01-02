// The films a page plays, by lesson id: the first lessons' own, and the Run trace of each lesson with resources.
import { ACTORS } from "./film-kit.mjs";
import { film as messagesFilm } from "./film-messages.mjs";
import { film as systemFilm } from "./film-system.mjs";
import { film as loopFilm } from "./film-loop.mjs";
import { film as retriesFilm } from "./film-retries.mjs";
import { film as planningFilm } from "./film-planning.mjs";
import { film as planModeFilm } from "./film-plan-mode.mjs";
import { film as cachingFilm } from "./film-caching.mjs";
import { film as indexesFilm } from "./film-indexes.mjs";
import { film as mcpLoadingFilm } from "./film-mcp-loading.mjs";
import { film as programFilm } from "./film-program.mjs";
import { film as asyncFilm } from "./film-async.mjs";
import { film as durableFilm } from "./film-durable.mjs";
import { film as approvalsFilm } from "./film-approvals.mjs";
import { film as steeringFilm } from "./film-steering.mjs";
import { film as alwaysOnFilm } from "./film-always-on.mjs";
import { film as subagentsFilm } from "./film-subagents.mjs";
import { film as swarmFilm } from "./film-swarm.mjs";
import { film as handoffsFilm } from "./film-handoffs.mjs";
import { film as agentMessagesFilm } from "./film-agent-messages.mjs";
import { film as coordinationFilm } from "./film-coordination.mjs";
import { film as teamsFilm } from "./film-teams.mjs";
import { film as remoteAgentsFilm } from "./film-remote-agents.mjs";
import { film as evalFilm } from "./film-eval.mjs";
import { film as trajectoryFilm } from "./film-trajectory.mjs";
import { film as resolvedFilm } from "./film-resolved.mjs";
import { film as finalStateFilm } from "./film-final-state.mjs";
import { film as isolationFilm } from "./film-isolation.mjs";
import { film as layersFilm } from "./film-layers.mjs";
import { film as doneCheckFilm } from "./film-done-check.mjs";
import { film as harnessFilm } from "./film-harness.mjs";
import { film as workersFilm } from "./film-workers.mjs";
import { film as askFilm } from "./film-ask.mjs";
import { film as integrateFilm } from "./film-integrate.mjs";
import { film as switchFilm } from "./film-switch.mjs";
import { film as improveFilm } from "./film-improve.mjs";
import { film as optimizeFilm } from "./film-optimize.mjs";
import { film as experienceFilm } from "./film-experience.mjs";
import { film as evolveFilm } from "./film-evolve.mjs";
import { film as selfEditFilm } from "./film-self-edit.mjs";
import { film as recursiveFilm } from "./film-recursive.mjs";

export { ACTORS };

export const films = Object.fromEntries(
  Object.entries({
    messages: messagesFilm,
    system: systemFilm,
    loop: loopFilm,
    retries: retriesFilm,
    planning: planningFilm,
    "plan-mode": planModeFilm,
    caching: cachingFilm,
    indexes: indexesFilm,
    "mcp-loading": mcpLoadingFilm,
    program: programFilm,
    async: asyncFilm,
    durable: durableFilm,
    approvals: approvalsFilm,
    steering: steeringFilm,
    "always-on": alwaysOnFilm,
    subagents: subagentsFilm,
    swarm: swarmFilm,
    handoffs: handoffsFilm,
    "agent-messages": agentMessagesFilm,
    coordination: coordinationFilm,
    teams: teamsFilm,
    "remote-agents": remoteAgentsFilm,
    eval: evalFilm,
    trajectory: trajectoryFilm,
    resolved: resolvedFilm,
    "final-state": finalStateFilm,
    isolation: isolationFilm,
    layers: layersFilm,
    "done-check": doneCheckFilm,
    harness: harnessFilm,
    workers: workersFilm,
    ask: askFilm,
    integrate: integrateFilm,
    switch: switchFilm,
    improve: improveFilm,
    optimize: optimizeFilm,
    experience: experienceFilm,
    evolve: evolveFilm,
    "self-edit": selfEditFilm,
    recursive: recursiveFilm,
  }).filter(([, spec]) => spec),
);

// Every event of a film in order, each knowing its phase.
export function events(id, settings) {
  const spec = films[id];
  const built = spec.build({ ...spec.defaults, ...settings });
  return {
    ...built,
    events: built.phases.flatMap((phase, index) => phase.events.map((event) => ({ ...event, phase: index }))),
  };
}
