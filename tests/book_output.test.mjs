import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  COOKBOOK_RUN, toolLayout, ANSWER_TOOL, DECODING_FRAMES, DECODING_MOTION, REPORT, REPORT_REQUEST, REPORT_SCHEMA, TOOL_DEFINITION, TOOL_FRAMES,
  TOOL_ERROR, TOOL_MOTION, TOOL_RETRY_REQUEST, answerTool, assistantToolMessage,
  toolCallMarkup, toolDefinitionText, toolResponseText,
  FORMAT_ANSWERS, answerChecks, answerToolMarkup, candidateTransition, carryWay, frameDuration, reportProblem, requestParts,
  structuredOutputMarkup, visibleTokenChoices,
} from "../book/learn/structured-output.mjs";
import { leadIn } from "../book/learn/lead-ins.mjs";

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-12, `${actual} != ${expected}`);

test("the request's schema rejects wrong types, missing fields and extra fields in valid JSON", () => {
  assert.equal(reportProblem(REPORT), null);
  const validJSON = JSON.parse('{"title":"Travel report","total":"125"}');
  assert.equal(reportProblem(validJSON), "total must be a number.");
  assert.equal(reportProblem({ title: "Travel report" }), "total is required.");
  assert.equal(reportProblem({ total: 125 }), "title is required.");
  assert.equal(reportProblem({ ...REPORT, memo: "extra" }), "Extra fields are not allowed.");
  assert.equal(reportProblem({ ...REPORT, total: NaN }), "total must be a number.");
  assert.deepEqual(REPORT_REQUEST.response_format.json_schema.schema, REPORT_SCHEMA);
  assert.equal(REPORT_REQUEST.response_format.json_schema.strict, true);
  assert.deepEqual(JSON.parse(Object.values(requestParts()).join("\n")), REPORT_REQUEST);
  assert.deepEqual(REPORT_SCHEMA.required, ["title", "total"]);
  assert.equal(REPORT_SCHEMA.additionalProperties, false);
});

test("decoding starts empty, filters before sampling and appends only the selected token", () => {
  assert.equal(DECODING_FRAMES[0].text, "");
  assert.equal(DECODING_FRAMES[1].text, '{"title":"Travel report","total":');
  for (const [index, frame] of DECODING_FRAMES.entries()) {
    if (frame.selected !== null) {
      const previous = DECODING_FRAMES[index - 1];
      assert.equal(previous.phase, "filter");
      assert.ok(frame.masked);
      assert.ok(frame.candidates.find(candidate => candidate.token === frame.selected)?.filtered > 0);
    }
    if (frame.appended) {
      const previous = DECODING_FRAMES[index - 1];
      assert.equal(previous.selected, frame.appended);
      assert.equal(frame.text, previous.text + frame.appended);
    }
  }
  const complete = DECODING_FRAMES.at(-1);
  assert.ok(complete.complete);
  assert.deepEqual(JSON.parse(complete.text), REPORT);
});

test("filtering zeroes invalid probability and this example chooses the most likely allowed token", () => {
  for (const frame of DECODING_FRAMES.filter(frame => frame.candidates.length)) {
    near(frame.candidates.reduce((sum, item) => sum + item.probability, 0), 1);
    near(frame.candidates.reduce((sum, item) => sum + item.filtered, 0), 1);
    const allowedMass = frame.candidates.reduce((sum, item) => sum + (item.valid ? item.probability : 0), 0);
    for (const item of frame.candidates)
      near(item.filtered, item.valid ? item.probability / allowedMass : 0);
  }
  for (const frame of DECODING_FRAMES.filter(frame => frame.selected)) {
    const chosen = frame.candidates.find(item => item.token === frame.selected);
    assert.equal(chosen.filtered, Math.max(...frame.candidates.map(item => item.filtered)));
  }
});

test("a brace cannot replace a missing number, but becomes valid once the number starts", () => {
  const before = DECODING_FRAMES.find(frame => frame.phase === "filter");
  const after = DECODING_FRAMES.find(frame => frame.phase === "filter" && frame.text.endsWith("1"));
  assert.equal(before.candidates.find(item => item.token === "}").filtered, 0);
  assert.ok(after.candidates.find(item => item.token === "}").filtered > 0);
  for (const frame of DECODING_FRAMES.filter(frame => frame.candidates.length))
    assert.ok(frame.candidates.filter(item => !item.valid).every(item => item.filtered === 0));
});

test("successive token sets vary their content and order, with time to read each replacement", () => {
  const rounds = DECODING_FRAMES.filter(frame => frame.phase === "score");
  const tokens = rounds.map(frame => frame.candidates.filter(item => !item.group).map(item => item.token));
  assert.ok(new Set(tokens.flat()).size >= 7);
  assert.notEqual(tokens[0].indexOf("}"), tokens[1].indexOf("}"));
  assert.ok(tokens.some(tokens => tokens.includes(",")) && tokens.some(tokens => tokens.includes("]")));
  assert.ok(DECODING_FRAMES.every(frame => frameDuration(frame) >= 1000 && frameDuration(frame) <= 2400));
  for (const frame of rounds) assert.ok(frameDuration(frame) >= 2000);
  assert.ok(frameDuration(DECODING_FRAMES[3]) >= 2000);
});

test("candidate contents reset only from the end of one token round to the start of the next", () => {
  const { exit, gap, enter, typing, token, probabilityMove, probabilityReveal } = DECODING_MOTION;
  assert.ok(exit >= 400 && gap >= 80 && enter >= 600);
  assert.ok(typing < frameDuration(DECODING_FRAMES[1]));
  assert.ok(probabilityMove >= 600 && probabilityMove < frameDuration(DECODING_FRAMES[3]));
  assert.ok(probabilityReveal >= 400 && probabilityReveal < frameDuration(DECODING_FRAMES[3]));
  for (const [index, frame] of DECODING_FRAMES.entries()) {
    if (!index) continue;
    const previous = DECODING_FRAMES[index - 1];
    const transition = candidateTransition(frame, previous);
    if (frame.phase === "score" && previous.phase === "append") {
      assert.ok(transition);
      assert.equal(transition.exit, exit);
      assert.equal(transition.gap, gap);
      assert.ok(transition.exit + transition.gap + transition.enter + 600 < frameDuration(frame));
    } else assert.equal(transition, null);
    if (frame.appended) assert.ok(token < frameDuration(frame));
  }
});

test("choices begin in model-probability order and keep their positions throughout each token round", () => {
  for (const frame of DECODING_FRAMES.filter(frame => frame.candidates.length)) {
    const ordered = visibleTokenChoices(frame);
    const values = ordered.map(item => item.probability);
    assert.deepEqual(values, [...values].sort((a, b) => b - a));
    assert.ok(ordered.every(item => !item.group));
  }
  let roundOrder;
  for (const frame of DECODING_FRAMES.filter(frame => frame.candidates.length)) {
    const order = visibleTokenChoices(frame).map(item => item.token);
    if (frame.phase === "score") roundOrder = order;
    else assert.deepEqual(order, roundOrder, "filtering and selection must not move the cards");
  }
  const rounds = DECODING_FRAMES.filter(frame => frame.phase === "score");
  assert.equal(new Set(rounds.map(frame => visibleTokenChoices(frame)[0].probability)).size, rounds.length);
  const braceFirst = rounds.find(frame => visibleTokenChoices(frame)[0].token === "}");
  assert.ok(braceFirst);
  const other = braceFirst.candidates.find(item => item.token === "0");
  assert.ok(visibleTokenChoices(braceFirst)[0].probability > other.probability);
});

test("the generic output tool takes its schema from the caller and returns native tool-use objects", () => {
  assert.deepEqual(ANSWER_TOOL.input_schema, REPORT_SCHEMA);
  const contact = { type: "object", properties: { email: { type: "string" } }, required: ["email"] };
  const tool = answerTool(contact);
  assert.equal(tool.name, ANSWER_TOOL.name);
  assert.equal(tool.name, "StructuredOutput");
  assert.equal(tool.description, ANSWER_TOOL.description);
  assert.deepEqual(tool.input_schema, contact);
  assert.ok(!Object.hasOwn(tool.input_schema.properties, "total"));
  assert.equal(ANSWER_TOOL.strict, false, "the failure example does not claim strict generation");
  assert.deepEqual(JSON.parse(toolDefinitionText()), TOOL_DEFINITION);
  const message = assistantToolMessage(REPORT);
  assert.equal(message.role, "assistant");
  const call = message.content[0];
  assert.equal(call.type, "tool_use");
  assert.equal(call.name, ANSWER_TOOL.name);
  assert.deepEqual(call.input, REPORT);
  for (const frame of TOOL_FRAMES) {
    assert.deepEqual(JSON.parse(toolResponseText(frame)), frame.response);
    assert.ok(!toolResponseText(frame).includes(String.fromCharCode(92)), "input is an object, not escaped JSON");
  }
});

test("a bad input is marked, rejected and returned as a matching tool result before the model retries", () => {
  assert.deepEqual(TOOL_FRAMES.map(frame => frame.phase), ["send", "call", "inspect", "reject", "retry", "accept"]);
  const [send, call, inspect, rejected, retry, accepted] = TOOL_FRAMES;
  const input = call.response.content[0].input;
  assert.equal(reportProblem(input), rejected.error);
  assert.ok(!toolCallMarkup(call).includes('<mark class="so-value-invalid">'));
  assert.ok(toolCallMarkup(inspect).includes('<mark class="so-value-invalid">'));
  assert.equal(rejected.feedback, TOOL_ERROR);
  assert.equal(TOOL_ERROR.role, "user");
  assert.equal(TOOL_ERROR.content[0].type, "tool_result");
  assert.equal(TOOL_ERROR.content[0].tool_use_id, call.response.content[0].id);
  assert.equal(TOOL_ERROR.content[0].content, rejected.error);
  assert.equal(TOOL_ERROR.content[0].is_error, true);
  assert.deepEqual(TOOL_RETRY_REQUEST.messages.slice(-2), [call.response, TOOL_ERROR]);
  assert.equal(reportProblem(retry.response.content[0].input), null);
  assert.notEqual(retry.response.content[0].id, call.response.content[0].id);
  assert.ok(toolCallMarkup(retry).includes('<mark class="so-value-correct">'));
  assert.ok(TOOL_FRAMES.slice(0, -1).every(frame => frame.accepted === null));
  assert.deepEqual(accepted.accepted, accepted.response.content[0].input);
  // Before the model has answered, the pane for its call is empty.
  assert.ok(/data-tool-response><\/code>/.test(toolCallMarkup(send)));
  // What Tools found stands under Tools, and only once a call has been checked.
  assert.ok(toolCallMarkup(rejected).includes('class="so-verdict is-no"'));
  assert.ok(toolCallMarkup(accepted).includes('class="so-verdict is-yes"'));
  for (const frame of [send, call, inspect, retry]) assert.ok(toolCallMarkup(frame).includes('class="so-verdict"'));
  // What Tools found keeps to the figure's right edge, where Tools stands in every layout, so it never passes it.
  for (const width of [824, 755, 600, 340]) {
    const layout = toolLayout(width);
    assert.equal(layout.spot.tools[0] + layout.part, layout.width, `${width}`);
    assert.match(toolCallMarkup(rejected, layout),
      new RegExp(`data-tool-verdict style="left:${layout.width}px;top:\\d+px;--so-verdict-x:-100%"`));
  }
  assert.ok(!/Harness|data-tool-check|so-tool-result/.test(toolCallMarkup(rejected)));
});

test("the tool figure plays on Claude Code's parts, where the answer is a tool call: one box rides along them", () => {
  const [send, , inspect, rejected, retry, accepted] = TOOL_FRAMES;
  // The stage has the five parts, and each step's box starts under the part the last one ended under.
  for (const part of ["App", "Loop", "Tools", "Model Client"])
    assert.ok(toolCallMarkup(send).includes(`</svg>${part}</span>`), part);
  assert.ok(toolCallMarkup(send).includes('class="sf-part is-outside">Model<'));
  for (const [index, frame] of TOOL_FRAMES.entries())
    if (index) assert.equal(frame.path[0], TOOL_FRAMES[index - 1].path.at(-1), frame.phase);
  // The prompt and the schema go from the interface to the model; a call is checked by Tools; a refused one goes
  // back to the model as an error; an accepted one goes on through the Loop to the interface.
  assert.deepEqual(send.path, ["interface", "loop", "client", "model"]);
  assert.equal(inspect.path.at(-1), "tools");
  assert.deepEqual([rejected.carry, rejected.path], ["error", ["tools", "loop", "client", "model"]]);
  assert.equal(retry.path.at(-1), "tools");
  assert.deepEqual([accepted.carry, accepted.path], ["answer", ["tools", "loop", "interface"]]);
  // A step lasts as long as its box travels at one speed, and then holds; a call leaves time to be typed.
  for (const frame of TOOL_FRAMES) {
    const way = carryWay(frame);
    assert.equal(frameDuration(frame), Math.round(way.length / TOOL_MOTION.speed * 1000) + TOOL_MOTION.hold);
    assert.deepEqual([way.points[0].offset, way.points.at(-1).offset], [0, 1]);
    assert.ok(toolCallMarkup(frame).includes(`data-tool-carry style="transform:translate(`));
  }
  for (const frame of TOOL_FRAMES.filter(frame => ["call", "retry"].includes(frame.phase)))
    assert.ok(frameDuration(frame) >= TOOL_MOTION.typing + 400);
  // The box is slow enough to read what it is called on the way.
  assert.ok(TOOL_MOTION.speed <= 200 && TOOL_MOTION.hold >= 700);
  assert.ok(TOOL_FRAMES.reduce((total, frame) => total + frameDuration(frame), 0) <= 26000);
  // An error travels in the color of a refusal, and no other box does.
  assert.deepEqual(TOOL_FRAMES.filter(frame => toolCallMarkup(frame).includes("so-carry is-error")).map(frame => frame.phase), ["reject"]);
});

test("the same request under three response formats: what is JSON, and what is the report", () => {
  // The marks are worked out from the answers: prose is not JSON, JSON object mode's answer parses with a string
  // where the number belongs, and only the schema's answer is the report.
  assert.deepEqual(FORMAT_ANSWERS.map(({ name }) => name), ["No format", "JSON object mode", "JSON Schema"]);
  assert.deepEqual(FORMAT_ANSWERS.map(({ answer }) => answerChecks(answer)),
    [{ json: false, schema: false }, { json: true, schema: false }, { json: true, schema: true }]);
  assert.equal(reportProblem(JSON.parse(FORMAT_ANSWERS[1].answer)), "total must be a number.");
  const markup = structuredOutputMarkup().replace(/\s+/g, " ");
  const formats = markup.slice(markup.indexOf('class="so-formats"'), markup.indexOf('id="so-ways-title"'));
  assert.equal(formats.split('class="so-format"').length - 1, 3);
  assert.deepEqual([...formats.matchAll(/<li class="is-(met|unmet)">/g)].map((match) => match[1]),
    ["unmet", "unmet", "met", "unmet", "met", "met"]);
  // It stands after the request that shows the schema and before the two ways to hold an answer to it.
  assert.ok(markup.indexOf('class="so-formats"') > markup.indexOf('class="so-example"'));
  assert.ok(formats.includes("json_object") && formats.includes("is a string where the schema asks for a number"));
});

test("the two ways stand side by side on the Loop's four parts, each marked where the schema is enforced", () => {
  const markup = structuredOutputMarkup().replace(/\s+/g, " ");
  const end = leadIn("output", "end").replace(/\s+/g, " ");
  const ways = markup.slice(markup.indexOf('id="so-ways-title"'), markup.indexOf('id="so-decoding-title"'));
  // The map of the two ways comes right after the formats, before the two sections it is a map of, under their
  // titles; strict mode is said to be asked for by the request and enforced by the provider. The line under the
  // map's heading names the two ways by the part that does each, and says no more than the map draws: this
  // runtime's own check, which the map has no part for, is said under In this cookbook.
  assert.ok(markup.indexOf('id="so-ways-title"') > markup.indexOf('class="so-formats"'));
  assert.ok(ways.includes(">Where a schema is enforced</h2>"));
  assert.ok(ways.includes('class="so-subtitle">At the provider as the model writes, or in Tools when the answer comes '
    + "as a tool call</p>"));
  assert.ok(markup.indexOf("In strict mode the provider sets invalid tokens") > markup.indexOf('id="so-decoding-title"'));
  assert.ok(markup.includes("<strong>at the provider</strong>, when the request asks for it"));
  // The runtime's own check, In this cookbook, comes straight after the provider's way and is the page's last section
  // before its code: an idea first, then the code. The tool call, the mechanism this runtime lacks, is Claude Code's;
  // it stands at the lesson's end, after the Code card and the idea to keep (app.mjs places the end there), and its
  // film is titled so and says it uses Claude's own message format.
  assert.ok(markup.indexOf('id="so-decoding-title"') < markup.indexOf('id="so-example-title"'));
  const cookbook = markup.slice(markup.indexOf('id="so-example-title"'));
  const between = markup.slice(markup.indexOf('id="so-decoding-title"'), markup.indexOf('id="so-example-title"'));
  assert.equal(between.split('class="so-section').length, 2, "In this cookbook follows Constrained decoding");
  assert.ok(!cookbook.includes('class="so-section'), "In this cookbook is the last section before the code");
  assert.ok(!markup.includes('id="so-tool-title"') && !markup.includes("StructuredOutput"),
    "nothing of Claude Code's tool call stands before the code");
  const page = readFileSync(new URL("../book/learn/app.mjs", import.meta.url), "utf8");
  const order = ["? structuredOutputMarkup()", "${codeCardMarkup(lesson)}", "${ideaToKeep(lesson, opensOnIdea(lesson))}",
    '${leadIn(lesson.id, "end")}'].map((part) => page.indexOf(part));
  assert.ok(order.every((at, index) => at > 0 && (!index || at > order[index - 1])), order.join(" "));
  assert.equal(leadIn("output", "before") + leadIn("output", "after"), "");
  assert.ok(cookbook.includes("Pass the schema to <code>agent.run</code> as <code>output_schema</code>"));
  assert.ok(cookbook.includes("sets <code>strict</code> only for a closed schema: every object requires all its fields"));
  assert.ok(cookbook.includes("Not every model has <strong>strict mode</strong>, so <code>parse_output</code>"
    + " checks each answer"));
  assert.ok(cookbook.includes("<code>parse_output</code> strips the code fence around the third answer"));
  assert.equal(leadIn("output", "end"), `<div class="lead-in is-end">${answerToolMarkup()}</div>`);
  const tooled = end.slice(end.indexOf('id="so-tool-title"'));
  assert.ok(end.indexOf('id="so-tool-title"') > 0);
  assert.ok(tooled.includes("Claude Code’s way") && tooled.includes("This runtime has no such tool"));
  assert.ok(tooled.includes("takes the second way on the map above"));
  assert.ok(tooled.includes(">In Claude Code: A Total Sent as a String Goes Back for Another Try<"));
  assert.ok(tooled.includes("<code>tool_use</code> block, its arguments in <code>input</code>"));
  const [decoding, tool] = ways.split('class="sf-side"').slice(1);
  assert.ok(decoding.startsWith("><h4>Constrained decoding</h4>") && tool.startsWith("><h4>Answer via a tool call</h4>"));
  for (const title of ["Constrained decoding", "Answer via a tool call"])
    assert.ok((markup + end).includes(`-title">${title}</h2>`), `${title} is a section below`);
  const spots = (side) => [...side.matchAll(/class="sf-spot( is-\w+)?"[^>]*>(?:<span class="sf-part[^"]*">(?:<svg[^]*?<\/svg>)?([^<]+)<\/span>)(?:<small>([^<]+)<\/small>)?/g)]
    .map(([, state = "", name, does = ""]) => [name, state.trim(), does]);
  // The same four parts in the same places. The model enforces the schema in one, Tools in the other; the first
  // does without Tools.
  assert.deepEqual(spots(decoding), [["Loop", "", ""], ["Tools", "is-idle", ""], ["Model Client", "", ""], ["Model", "is-on", "filters tokens"]]);
  assert.deepEqual(spots(tool), [["Loop", "", ""], ["Tools", "is-on", "validates the call"], ["Model Client", "", ""], ["Model", "", ""]]);
  const lines = (side) => [...side.matchAll(/<small style[^>]*>([^<]+)<\/small>/g)].map((match) => match[1]);
  assert.deepEqual(lines(decoding), ["request", "response"]);
  // Only the way through Tools has a line back for an answer that failed.
  assert.deepEqual(lines(tool), ["tool call", "error", "request", "response"]);
  assert.ok(!/<p(?:>| (?!class="so-subtitle"))/.test(ways), "no sentence: the pictures and the line beside the heading say it");
});

test("the page locates the schema in a request and keeps both mechanisms independently playable", () => {
  // The page's own sections hold the decoding figure; its end, after the code, holds the tool call's.
  const markup = (structuredOutputMarkup() + leadIn("output", "end")).replace(/\s+/g, " ");
  assert.equal((markup.match(/data-output-figure=/g) || []).length, 2);
  assert.ok(markup.indexOf('data-output-figure="decoding"') < markup.indexOf('data-output-figure="tool"'));
  // Each plays on the transport every figure has: back, Play and next, the clock, and a plain track.
  assert.equal((markup.match(/data-tw="play"/g) || []).length, 2);
  // Each can be stepped by hand, one step back or one step on.
  assert.equal((markup.match(/data-tw="frame-back"/g) || []).length, 2);
  assert.equal((markup.match(/data-tw="frame-next"/g) || []).length, 2);
  assert.equal((markup.match(/data-timecode/g) || []).length, 2);
  assert.equal((markup.match(/class="tw-controls flow-timeline is-plain"/g) || []).length, 2);
  assert.ok(!/role="tab|data-tw-stage|\$\{|one model reply|vocabulary excerpt|alternative/i.test(markup));
  assert.ok(!/tokenization simplified|Illustrative|More tokens|<table|See the full request/.test(markup));
  assert.ok(markup.includes('class="so-request-focus"'));
  assert.ok(markup.includes('aria-label="Other possible tokens"'));
  assert.ok(!/data-output-token>\s*…/.test(markup));
  assert.equal((markup.match(/class="so-stage-indicator"/g) || []).length, 1);
  assert.ok(markup.includes('class="so-generated-text"'));
  assert.ok(markup.includes("<del"), "filtering preserves the old probability beside the replacement");
  // No picture in the first section repeats the part the lesson is about: the page's top row names it.
  const first = markup.slice(0, markup.indexOf('id="so-formats-title"'));
  assert.ok(!markup.includes("sf-exchange") && !first.includes("lead-figure"));
  assert.ok(!/so-intro-heading[^]*?<\/h2>[^]*?sf-part c-reach/.test(first));
  // The first section is its heading and the line beside it, which says what a schema is and names JSON Schema
  // as the way one is written, and says what the request's `strict` asks for before the request shows it; then the
  // request. No paragraph repeats the line, and nothing stops to define JSON, which the reader has used since lesson 01.
  const opening = markup.slice(markup.indexOf('id="so-shape-title"'), markup.indexOf('class="so-contract"'));
  assert.ok(opening.startsWith('id="so-shape-title">Schema</h2>'));
  assert.ok(/class="so-subtitle">The fields an answer must have and the type of each, written as JSON Schema;\s+<code>strict<\/code> asks the provider to enforce it</.test(opening));
  assert.equal(opening.split("<p").length - 1, 1, "the line beside the heading is the only sentence before the request");
  assert.ok(!/JSON is|JSON stands/i.test(markup));
  // It gives no example before the request has shown the report: `total` and "125" come under the request.
  assert.ok(!/total|125/.test(opening.replace(/<[^>]+>/g, "")));
  assert.ok(markup.indexOf("is a string where the schema asks for a number") > markup.indexOf('class="so-example"'));
  for (const text of ["JSON Schema", "the type of each", "response_format",
    "message.content", "before sampling", "at the provider", "input_schema",
    "Assistant tool call", "StructuredOutput", "In this cookbook", "source data"])
    assert.ok(markup.includes(text), text);
});

test("the Schema section stands its answer under its request where narrow, and its JSON wraps under each line's start", () => {
  const markup = structuredOutputMarkup();
  const contract = markup.slice(markup.indexOf('class="so-contract"'), markup.indexOf('id="so-formats-title"'));
  const hangs = [...contract.matchAll(/class="code-hang" style="--hang:(\d+)"/g)].map(match => Number(match[1]));
  const text = [...Object.values(requestParts()).join("\n").split("\n"), ...JSON.stringify(REPORT, null, 2).split("\n")];
  assert.deepEqual(hangs, text.map(line => line.match(/^ */)[0].length));
  // Side by side the answer keeps its lines whole and the request takes the rest; under 720px the answer stands
  // under the request, the arrow turned down.
  const css = readFileSync(new URL("../book/learn/structured-output.css", import.meta.url), "utf8");
  assert.match(css, /\.so-intro \{ container: so-schema \/ inline-size; \}/);
  assert.match(css, /grid-template-columns: minmax\(0, 2fr\) 24px minmax\(max-content, 1fr\);/);
  assert.match(css, /@container so-schema \(max-width: 720px\) \{\n {2}\.so-contract \{ grid-template-columns: minmax\(0, 1fr\); gap: 12px; \}\n {2}\.so-contract > \.so-arrow \{ justify-self: center; transform: rotate\(90deg\); \}/);
  // A section's line beside its heading drops under it where the two do not fit on one line.
  assert.match(css, /\.so-intro-heading \{ display: flex; align-items: baseline; flex-wrap: wrap;/);
});

test("code in the page's running text, its notes and the run's result takes the tint of every lesson's running text", () => {
  const css = readFileSync(new URL("../book/learn/structured-output.css", import.meta.url), "utf8");
  const shared = readFileSync(new URL("../book/learn/styles.css", import.meta.url), "utf8");
  const declarations = selector => css.match(new RegExp(`\\n${selector.replace(/[.>]/g, "\\$&")} \\{([^}]*)\\}`))?.[1].trim();
  const keep = shared.match(/\.keep-notes code \{([^}]*)\}/)[1].trim();
  assert.equal(declarations(".so-section > p code"), keep);
  // No rule of the page's own takes the ink or the size back from a note's code.
  assert.doesNotMatch(css, /\.so-note code/);
  // The code is in the sections' own paragraphs: their text, a note and the run's result, and at the lesson's end the
  // tool call's sentence and the note under its figure, which take the same tint as every lead-in's (lead-ins.css).
  const leads = readFileSync(new URL("../book/learn/lead-ins.css", import.meta.url), "utf8");
  assert.equal(leads.match(/\n\.lead-text code, \.lead-note code[^{]*\{([^}]*)\}/)[1].trim(), keep);
  const paragraphs = [...(structuredOutputMarkup() + answerToolMarkup())
    .matchAll(/<p(?: class="(?:so-(?:note|footnote|run-result)|lead-(?:text|note))")?>([\s\S]*?)<\/p>/g)]
    .map(([, text]) => text);
  for (const name of ["StructuredOutput", "input_schema", '"total": "125"', '"strict": false', "output_schema",
    "response_format", "parse_output", "result.output"])
    assert.ok(paragraphs.some(text => [name, name.replace(/"/g, "&quot;")].some(form => text.includes(`<code>${form}</code>`))), name);
});

test("the lesson ends on its idea: a schema asks for a shape, and the runtime checks every answer", () => {
  const lesson = JSON.parse(readFileSync(new URL("../book/learn/curriculum.json", import.meta.url), "utf8"))
    .lessons.find(item => item.id === "output");
  assert.match(lesson.takeaway, /\*\*checks every answer\*\* with `parse_output`/);
  assert.match(lesson.takeaway, /\*\*sends a wrong one back\*\* as a notice/);
  assert.deepEqual(lesson.concepts, []);
});

test("the tool figure's parts fit the figure's width, and a box rests only on a line longer than itself", () => {
  // The widest box, "prompt + schema", is 130px wide; a line between two parts runs from 8px past one to 8px short
  // of the next.
  const lines = (layout) => [["loop", "tools"], ["client", "model"], ["interface", "loop"], ["loop", "client"]]
    .map(([a, b]) => [layout.spot[a], layout.spot[b]])
    .map(([[ax, ay], [bx, by]]) => ay === by ? bx - ax - layout.part - 16 : by - ay - 44 - 12);
  assert.equal(toolLayout(824).name, "wide");
  assert.equal(toolLayout(824).width, 824);
  for (const width of [1009, 824, 755, 740]) {
    const layout = toolLayout(width);
    assert.equal(layout.name, "wide", width);
    assert.ok(layout.width <= Math.max(width, 824) && layout.width <= 824, width);
    assert.ok(lines(layout).slice(0, 2).every((length) => length >= 130), width);
  }
  for (const width of [720, 560, 415]) {
    const layout = toolLayout(width);
    assert.equal(layout.name, "narrow", width);
    assert.ok(layout.width <= width, width);
    assert.ok(lines(layout).slice(0, 2).every((length) => length >= 130), width);
    // In three rows a box on a line between rows is under 30px tall, so it fits there too.
    assert.ok(lines(layout).slice(2).every((length) => length >= 30), width);
  }
  // On a phone the line is shorter than the box, so the box travels as a dot, and the parts still fit.
  for (const width of [314, 306]) {
    const layout = toolLayout(width);
    assert.equal(layout.name, "dot", width);
    assert.ok(layout.width <= width, width);
    assert.ok(toolCallMarkup(TOOL_FRAMES[0], layout).includes('class="so-map is-dot"'));
  }
  // No two parts overlap at any width.
  for (const width of [1009, 755, 600, 415, 306]) {
    const { spot, part } = toolLayout(width);
    const boxes = Object.values(spot);
    for (const [i, [ax, ay]] of boxes.entries())
      for (const [bx, by] of boxes.slice(i + 1)) assert.ok(Math.abs(ax - bx) >= part + 16 || Math.abs(ay - by) >= 44 + 40, width);
  }
});

// In this cookbook shows the runtime's own way, as examples/13_output.py runs it: what it prints, row for row.
function python(args) {
  try {
    return execFileSync(process.env.PYTHON ?? "python3", args, { cwd: new URL("../", import.meta.url), encoding: "utf8",
      timeout: 30000 });
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}
const printed = python(["-m", "examples.13_output"]);
test("In this cookbook shows the messages example 13 prints", { skip: printed === null && "python3 is missing" }, () => {
  const rows = [], lines = printed.trimEnd().split("\n");
  for (const line of lines) {
    const match = line.match(/^(assistant|notice): (.*)$/);
    if (match) rows.push([match[1], match[2]]);
    else if (rows.length && !/^(asked for|output|model turns):/.test(line)) rows.at(-1)[1] += "\n" + line;
  }
  assert.deepEqual(rows, COOKBOOK_RUN.messages);
  assert.ok(lines.includes(`output: ${COOKBOOK_RUN.output}`));
  assert.ok(lines.includes(`model turns: ${COOKBOOK_RUN.turns}`));
  const source = execFileSync("cat", ["examples/13_output.py"], { cwd: new URL("../", import.meta.url), encoding: "utf8" });
  assert.ok(source.includes(`agent.run(${JSON.stringify(COOKBOOK_RUN.task)}`));
  // A notice is a role of its own, which the runtime adds; the page draws it in the runtime's color.
  const markup = structuredOutputMarkup();
  assert.equal((markup.match(/<span class="player-chip actor-runtime">notice<\/span>/g) || []).length, 2);
  assert.equal((markup.match(/<span class="player-chip actor-model">assistant<\/span>/g) || []).length, 3);
});
