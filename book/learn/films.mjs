// Every lesson's film, by lesson id. A lesson whose module exports `film = null` keeps its four steps.
import { ACTORS } from "./film-kit.mjs";
import { film as messagesFilm } from "./film-messages.mjs";
import { film as systemFilm } from "./film-system.mjs";
import { film as toolsFilm } from "./film-tools.mjs";
import { film as loopFilm } from "./film-loop.mjs";
import { film as streamFilm } from "./film-stream.mjs";
import { film as hooksFilm } from "./film-hooks.mjs";
import { film as compactionFilm } from "./film-compaction.mjs";
import { film as outputFilm } from "./film-output.mjs";
import { film as memoryFilm } from "./film-memory.mjs";
import { film as revisionsFilm } from "./film-revisions.mjs";
import { film as retrievalFilm } from "./film-retrieval.mjs";
import { film as skillsFilm } from "./film-skills.mjs";
import { film as mcpFilm } from "./film-mcp.mjs";
import { film as planningFilm } from "./film-planning.mjs";
import { film as programFilm } from "./film-program.mjs";
import { film as asyncFilm } from "./film-async.mjs";
import { film as sessionsFilm } from "./film-sessions.mjs";
import { film as resumeFilm } from "./film-resume.mjs";
import { film as safetyFilm } from "./film-safety.mjs";
import { film as capabilitiesFilm } from "./film-capabilities.mjs";
import { film as durableFilm } from "./film-durable.mjs";
import { film as approvalsFilm } from "./film-approvals.mjs";
import { film as subagentsFilm } from "./film-subagents.mjs";
import { film as coordinationFilm } from "./film-coordination.mjs";
import { film as evalFilm } from "./film-eval.mjs";
import { film as trajectoryFilm } from "./film-trajectory.mjs";

export { ACTORS };

export const films = Object.fromEntries(
  Object.entries({
    messages: messagesFilm,
    system: systemFilm,
    tools: toolsFilm,
    loop: loopFilm,
    stream: streamFilm,
    hooks: hooksFilm,
    compaction: compactionFilm,
    output: outputFilm,
    memory: memoryFilm,
    revisions: revisionsFilm,
    retrieval: retrievalFilm,
    skills: skillsFilm,
    mcp: mcpFilm,
    planning: planningFilm,
    program: programFilm,
    async: asyncFilm,
    sessions: sessionsFilm,
    resume: resumeFilm,
    safety: safetyFilm,
    capabilities: capabilitiesFilm,
    durable: durableFilm,
    approvals: approvalsFilm,
    subagents: subagentsFilm,
    coordination: coordinationFilm,
    eval: evalFilm,
    trajectory: trajectoryFilm,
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
