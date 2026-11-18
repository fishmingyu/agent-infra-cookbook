# Learning through questions

The [Talk to an LLM](../book/learn/request.html) is the first entry in the course directory, before message history:
the reader picks one of three messages and toggles optional request fields. The page uses the
existing course shell, with no separate top-level navigation entry. The book runs as static pages, so a
scripted model answers: its replies are written in advance and shaped by the request's fields, and no API key
is needed or held. This introduction is marked complete when a valid Send starts
a request, without waiting for the reply. The Next link only navigates.
Disabled options are omitted rather than set to provider defaults. A live preview
shows the proposed JSON; after Send, a separate snapshot shows the body that was sent.
Parsed output, raw JSON/SSE and timestamped events expose the same request from three views.
No earlier response is accumulated into a later send, and offered tool schemas
never grant execution.

The [durable dispatch replay](../book/learn/swarm-dispatch.html) starts with a
lost publication return: must the model run again? Learners choose real host
operation names and inspect three journals, persistent worker capacity and
dependency readiness. Nine authored branches distinguish saved answers from
interrupted inference, exact-call approval, verifier rejection, stale ownership
and task-level replay vetoes. No-change probes explain why an attempted action
did not advance. Python public-interface traces pin all 100 checkpoints; the
browser replays them with source/comparison request counters and unmeasured
billing usage. Back/reset are replay navigation, not undo semantics.

The Agent Lab helps Python developers build a mental model before following a
runtime's implementation. The entry point asks what makes a model an agent and
lets the reader advance a proposed tool call into a simulated execution. The
full reference remains a click away; it is not a prerequisite to the experiment.

## Eight stages, one report assistant

The [learning routes](learning-path.md) organize 27 questions around eight concerns:
the basic agent, sessions, context and memory, extending the agent, safety and permissions,
multi-agent work, long-horizon tasks, and evaluation. The recommended core
route has 17 lessons (the introduction and 16 questions); 11 optional deep
dives complete the 28-lesson course. Every core question's prerequisites are also core questions and occur earlier in the route.
Prerequisites are suggestions rather than access gates.

Use the same expense-report assistant to connect the stages. Each group names
the design capability its reader is working toward; each question explains its
place in that design. A stage ends with an ungraded design checkpoint. The labs
keep their concrete local scenarios and do not claim to execute an integrated
report application. This thread connects concepts without replacing their
mechanism-specific experiments or revealing prediction answers.

Question numbers follow learning order. Phase labels retain implementation
order, and the reference uses the same eight subject areas. A lesson's reference
panel explicitly names its Phase or API reference. Existing lesson ids, routes
and browser progress remain stable when the teaching order changes.

## One question, one film

A question shows its mechanism before it explains it. The page opens with a
film: one concrete run of the question's scenario, played event by event in a
fixed box. Each row says who acted (you as `user`, the model as `assistant`,
the app, a tool, the session, the runtime) and what changed, in the runtime's
own terms; a bar shows what the run holds after each event; the panel
highlights the line of a short Python sketch that did it and says why it
matters. The reader can play, step,
scrub or click any event. The original playback instructions stay visible below
the controls; the reading panel explains the current event and its key point.

1. **Watch.** The default run is the instructive one: the mechanism working as
   designed, with sizes and counts the reader can follow.
2. **Change the condition.** One setting exposes the condition the question is
   about, such as the task or `compact_at`. Changing it replays the run; where
   the question warns about a failure, one option shows it.
3. **Keep the idea.** Under the film, the idea to keep names the boundary the
   run exposed. A note follows it only for something the page has not shown, such
   as a limit the film does not play. The idea is one paragraph under a
   heading; a note is a short name with one line beside it, in rows of equal
   height, and never a paragraph of its own. "Go deeper" then lists, each as a
   title and one line, the lesson's chapter, code and example in this book, and
   one to three pages from other agents. Such a page's title starts with the
   agent's mark and name and says, in a few words, what is worth reading there.
4. **Review, where a good one exists.** A review asks the reader to put the
   lesson's picture back together, on an example the page has not used. It
   repeats no sentence of the lesson and brings in nothing the lesson did not
   show. Two lessons have one, each in a different form: choose the request
   an app should send (Message history), and drag the steps of a run into
   order (The agent loop). A step is a role chip and what that role does.
   Nothing is marked until the reader asks; then a misplaced piece says why,
   and the reader corrects it in place. A lesson for which no such activity has been
   found ends with a button that marks it complete. A review never asks the
   reader to find a line in a log, and the page asks for no free text, because
   it could not answer it.

Nine lessons open with a flow figure instead of a film: Structured output,
Session storage, Session resume, Branches, Context compaction, Hooks, MCP
client, Approval & sandbox and Permissions. Each is about where a part stands and what it does to what
passes it, which a list of events shows poorly. A flow figure has no setting to
choose and no bars; it names parts, shows payloads, and carries no code and no
sentences. Its tabs are the places or steps the lesson is about, each with a
few words on what happens there.

The MCP figure shows the server's tools as labels that travel: from the server
to the MCP client and on into the tools, where they sit beside a local tool. A
call then goes from the loop through the tools and the client to the server,
and a tool the server adds later reaches the tools only after the client lists
again. The safety figure puts two gates on one line: a person at the first lets
a command start or not, and the sandbox at the second lets a started command's
write inside the project land and stops the one outside it.

The Permissions figure has one check on the line from the loop to the tools.
The application hands it who the run is for and what that user may do. The
call that reads a web page passes, the page's text comes back to the loop, and
the call that does what the page asks stops at the check; a call inside the
permissions then passes it.

The Structured output figure teaches two ways to make an answer fit a schema,
one per stage, and each stage fades the other's part. In the first, the
request carries the schema to the provider, where it stays beside the model:
of two tokens the model could write next, the one that does not fit is
stopped, and the answer that comes out fits. In the second there is no such
constraint. The runtime adds a tool whose parameters are the schema, the
model answers by calling it, a call with wrong arguments is stopped and an
error goes back to the model, and the next call is taken. A tab of a figure
says what happens in general words; it never uses the values of the example.

The Session storage figure is two columns that play together, so the reader
compares them at every moment. Each is a program drawn as a window with a
title bar that says whether it is running, and under it the disk. The left
program keeps the conversation in memory only and its disk stays empty; the
right one also writes every message to a file, `chat.db`. Its tabs are three
moments: a conversation; the programs stop, both windows empty and only the
file is left; the programs start again, the right one has yesterday's
messages back in its window, and the same follow-up gets a question on the
left and the work on the right. The figure names things a reader has seen (a
program, a disk, a file) before it names the runtime's parts, and its last
frame is what each choice costs.

Session storage and Session resume are the two parts of one unit. The Session resume figure adds the tools and
a file outside the process: a tool call changes the file, and the call and its
result are stored as one batch; the process ends, and a new one sends the
record to the model and gets the answer without visiting the tools again.

The Branches figure has no runtime part in it. It draws the messages in
storage as a tree and each session as an id standing at the last message it
holds: a fork is a second id at an earlier message, with what it adds hanging
from there, and a rewind moves an id back along its own line while the
messages it leaves stay, fainter. Branches is the one lesson with no film,
prediction or experiment behind it: a figure, the idea to keep and readings.

The Context compaction figure is drawn to scale. The session's messages are
one bar and the request another, the same messages above each other, with the
window the request must fit and the size it is compacted at marked on it. The
request grows with the session; left alone it passes the end of the window;
compacted, its older turn shrinks into a summary while the session's bar stays
as it was.

The Hooks figure draws the loop, the model client and tools, the four lines
between them, and the hook standing across three of those lines, with a
numbered gate on each. There is one stage per place the loop calls a hook, and
its tab carries the gate's number, the place's name and what this hook does
there: it adds a saved fact to the request, refuses a write, and masks a secret
in a result. A request, a tool call and a result travel the lines; at the gate
each is changed, stopped or let through, and the reader sees it happen. A
refused call goes straight back to the loop as its own result. The figure names
parts and shows payloads. It carries no code and no sentences, and it has no
setting to choose. Tools has a walkthrough in the same frame.

A film is a teaching model, not a recording: its events come from
`book/learn/film-<id>.mjs`, sizes are illustrative, and the tests pin each
film to the contract its question teaches.

Completion records a finished review or the reader's own mark, and where there
is a review, whether the first try was right; neither is proof of mastery or a
real-model evaluation. Approximate reading times are guidance rather than
measured outcomes. Every question remains accessible regardless of progress.

## Engineering figures

The standalone claim-recovery experiment, linked from the home page, extends
the coordination lesson without changing the course route or progress
keys. It follows one task across admission, expiry, recovery, reassignment and
publication. Worker lifetimes occupy separate lanes from the SQLite journal;
a dependency DAG opens only when completion commits. Prediction, policy controls,
step navigation, an independent debugging trace and SVG export accompany it.
Its state vectors are checked against the public Python Board API, not just a
second JavaScript implementation. It never starts workers in the browser.

A figure must explain a mechanism through real components, interfaces, state
owners and boundary crossings. Use a system architecture, sequence diagram,
execution pipeline, dependency DAG or state projection according to the question.
Do not reduce every mechanism to the same row of cards or replace technical
components with decorative metaphors. Layout carries information.

The home page provides a runtime architecture map at one level of detail: parts,
not functions. Six main parts carry a run: the loop, context, the session, the
model client, tools and the MCP client. The loop saves each step to the session,
context selects from that history and gives the loop the model's view, and the
loop exchanges requests with the model client and tool calls with tools. A
smaller part sits above the main part it belongs to (hooks, memory). Multi-agent
work stands alone inside the runtime: it is more runs of the same picture, not
one part of a run. The runtime is a white panel on a grey ground that stands for
everything outside it, so the map uses no warm tint. The interface sits on the
panel's top edge, where a run comes in, and the sandbox on its bottom edge,
where a tool reaches the systems below. A numbered tab on a part opens a
question about it, so every question has a place on the map. Each lesson then
exposes the relevant mechanism:

- Message selection: stored conversation versus serialized request payload.
- Tool execution: dispatch, argument validation, policy gates, handler and receipt.
- Agent loop: a sequence diagram with one band per request, activation bars,
  dotted replies and a whole-batch commit before each re-ask.
- Streaming: incremental display versus complete-response execution release.
- Sessions: a stored conversation that a new process reads back and sends before
  the new message.
- Resume: a lifetime diagram of the external effect, process memory, durable
  storage and a resumed run on one time axis, cut by the process exit.
- Durable execution: the task journal, worker and external backend as three
  lanes on one timeline, a movable crash boundary, then the recovery decision.
- Compaction: stored history projected onto the derived model view, then onto a
  capacity budget drawn to the same unit scale, with any overflow hatched.
- Safety: approval to start versus an isolating backend's filesystem authority.
- Evaluation: one cell per attempt, the scored denominator bracketed apart from
  API errors, and the estimators computed from it.
- Subagents: a dependency DAG paired with an accurately scaled schedule.
- Async tools: four dual-resource schedules on one time scale, with safe result
  delivery, prefill, request overhead and readiness dependencies shown separately.
- MCP: source transport, host catalog, permission, tool search, schema loading and model request.
- Hooks: a proposed call, the hook that may refuse it, and the handler it reaches or does not.
- Output: parse, schema validation, correction notices and bounded publication.
- Memory: saved facts and an empty new session, and what of each reaches a fresh request.
- Revisions: an append-only archive, the latest row of a key, and the expiry or deletion that leaves it out.
- Skills: discovery intersected with current permission, metadata before bodies.
- Plans: a dependency DAG whose edges open only on verification.
- Retrieval: saved passages, the search that returns two of them, and the request they enter.
- Programs: a bounded data plane where intermediate results stay out of the model's context.
- Approvals: a sequence across a restart, with the decision bound to one exact call.
- Coordination: separate draft branches and a revision-checked publication.
- Capabilities: a trust boundary between run context and untrusted page data.
- Trajectory: answer, trace and environment graded separately, beside a token budget gate.

The discovery, planning, program, approval, coordination, capability
and trajectory experiments expose controls for an unsafe alternative as a
counterfactual; those controls do not disable policy in the real runtime.

Figures belong to the page: they share its background, sans-serif type and
light or dark theme, and use one accent. A tinted region marks a system boundary;
a warmer tint marks systems outside the process. Thin grey lines carry data or
calls; dashed lines represent policy or notifications, dotted lines replies.
Blue marks the selected component or observed path; red marks refusal or
failure. The outline tells a component's kind: a rounded box for a runtime
component, a filled box for an external system, a cylinder for stored state,
cut corners for a check or policy gate, and a folded corner for a payload or
record. A component shows its name, plus code or data only where the lesson
needs it; monospace is reserved for code and data. Labels are plain text beside
their line. The page heading names a figure, so the figure carries no title of
its own; it ends with a legend of the line styles and kinds it uses, so an
exported SVG still explains itself.

Name the information crossing each important interface. Give each figure one
clear claim and an invariant or limitation that constrains that claim. Text in a
component wraps rather than being cut off, and labels never sit on a component;
the layout test checks both in every state a figure can show.

The live diagram follows the experiment's observations. A loop picture must not
reveal values from future events. The three selectable states in Understand show
contrasting conditions; when two states share settings, the picture still
differs, as the resume walkthrough stops before the process exits in its first
state. Inspection buttons expose component contracts; the same
state is available as text. On narrow screens, preserve the authored topology in
an internally scrollable viewport. Expansion, zoom and standalone SVG export
support closer reading without shrinking technical labels into illegibility.

The visual direction follows restrained technical explainers: the agent-pattern
diagrams in Anthropic's
[Building effective agents](https://www.anthropic.com/research/building-effective-agents),
and the interactive essays of Bartosz Ciechanowski and Sam Rose, which explain
with layout and motion rather than labels. The figures in this repository are
original diagrams of this runtime; they reuse no illustrations and imply no
identical architecture.

## The lessons

A lesson's title is its topic. The line under it is one sentence: what the part
does, or a question about the topic itself. Neither names one example, which a
reader could not place before the lesson and would take for the whole of it.

| Lesson | What the experiment makes visible |
| --- | --- |
| Message history | Only included messages provide conversation evidence |
| System prompt | General instructions apply across turns; a new user question does not replace them |
| Tools & execution | A structured proposal is separate from handler execution |
| The agent loop | Tool results feed another request; the final turn cannot execute pending calls |
| Streaming | Display fragments do not establish a validated response or a completed effect |
| Hooks | Your code runs before a request, before a tool call and after it; what it changes lasts for that one |
| Context compaction | A smaller context view can coexist with the full stored history |
| Structured output | Validation and bounded repair precede publication of structured output |
| Saved facts | Chosen facts outlive a conversation; its messages do not |
| Updates & expiry | A search reads the latest row of a key; expiry and deletion revive nothing older |
| Retrieval | A search returns the passages a question needs, each with its source |
| Skills | Discover relevant context on demand, then intersect it with current authority |
| MCP client | Discovery, registry refresh and per-request selection are separate |
| Plans & verification | Verification releases dependencies; a revision invalidates only the affected subgraph |
| Programmatic tools | Orchestration and data reduction move into bounded code that keeps tool policy |
| Async tools | Resource overlap, batch barriers and result-delivery boundaries differ |
| Session resume | Effects, in-memory records and durable batches have different lifetimes |
| Approval & sandbox | User approval and process isolation are independent controls |
| Permissions | Untrusted data is labeled; trusted identity and argument rules decide at execution |
| Durable execution | Intent, attempts, external effects, saved results and safe replay have distinct commit boundaries |
| Durable approvals | A pending decision persists and binds to the exact operation it authorizes |
| Subagents | Independent work can overlap, but dependencies remain |
| Agent coordination | Bound identities, isolated drafts and revision checks protect shared results |
| Evaluation | At-least-one success differs from consistent success; errors remain visible |
| Outcomes | Grade actual outcomes, keep trajectory evidence and keep resource measurements explicit |

## Keep the teaching model honest

The experiments are deterministic models of a few contracts, implemented in
[labs.mjs](../book/learn/labs.mjs). They never invoke the Python runtime, a
provider or a shell. Mark them as simulations next to the controls and describe
their limits where a result could otherwise be mistaken for evidence:

- A scripted answer says nothing about a live model's capabilities.
- Context sizes and scheduling time units are illustrative; they are not token
  measurements or latency benchmarks.
- The compaction scenario assumes older history worth summarizing. A requested
  output reservation can still make the resulting request too large.
- Persisting a tool result supports recovery; it does not guarantee exactly-once
  external effects. The model may propose a new execution after resume.
- The durable crash model is illustrative; example 16 kills real workers to test
  the Python journal. Turning off backend deduplication in the lab shows what an
  invalid replay-safety promise costs.
- The sandbox experiment depicts a configured isolating backend. It does not
  describe LocalSandbox or claim to detect prompt injection.
- Narrowing a request's tools must survive an MCP discovery refresh.
- Schema context depends on loading policy for both ordinary functions and MCP
  tools. The MCP lab contrasts eager and deferred loading with synthetic schema
  counts/units. Native Anthropic inline references preserve their prefix; this
  cookbook changes its Chat Completions tools array and measures no cache hits.
- Memory facts in the lab stay in the tab and are separate from the runtime's
  JSON memory store. Progress and explanation notes use browser storage.

The simulation tests pin these distinctions. Question feedback should teach the
same contract as the corresponding phase doc and linked Python implementation.
When the runtime changes, update all three together.

## Presentation

Use a readable, responsive workbench with one dominant question and one set of
controls. Keep optional source detail beside or below the activity. Provide
keyboard-accessible choices, visible focus, dialog dismissal, a skip link,
reduced-motion support and light/dark themes. Narrow screens use a collapsible
path and keep the experiment in one column.

Search locates questions by their concepts and titles. Progress and optional
explanation notes are local to the current browser. If browser storage is
blocked, the course still works for the current visit; no account is required.

The [maintenance reference](reference/learning-book.md) describes the files,
build process, state and checks.
