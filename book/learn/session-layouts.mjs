// Geometry for the session overview and its expanded comparison. Message origins and commit order stay fixed.
const filesystemLabel = '<span class="session-filesystem-title">File System</span>';
const cylinder = `<svg class="session-record-cylinder" viewBox="0 0 468 208" preserveAspectRatio="none"
  aria-hidden="true"><path d="M1 14C1 -3 467 -3 467 14V193C467 211 1 211 1 193Z"/><path d="M1 14C1 32 467 32 467 14"
  style="fill:none"/></svg><span class="session-store-title">Session</span>`;
const fileEntry = width => `<div class="session-file" style="width:${width}px" aria-label="Report saved">
  <svg class="session-document" viewBox="0 0 20 24" aria-hidden="true">
    <path d="M4 2h7l5 5v15H4ZM11 2v5h5"/></svg>
  <span>Report</span><svg class="session-file-check" viewBox="0 0 16 16" aria-hidden="true">
    <path d="m3 8 3 3 7-7"/></svg></div>`;

// On a phone (`phone`) the overview stands on a stage 336 wide, which a 360px screen shows whole at 0.8: the Loop
// under the Model Client with Tools under it, Context beside the Loop, Session and the file system under them outside
// the app; Context's rows and Session's under it, 328 wide, so no message is cut at the view's edge. A row on its way
// waits over Context, as it does beside it on a desktop, the part it comes from over its words.
export function sessionLayout(scene, layout) {
  const expanded = layout === "expanded", phone = layout === "phone";
  const context = expanded ? [552, 82, 468, 182] : phone ? [4, 598, 328, 182] : [552, 78, 468, 182];
  const session = expanded ? [552, 296, 468, 208] : phone ? [4, 820, 328, 182] : [552, 310, 468, 182];
  // A node is wide enough for a part's mark and the longest name, Model Client.
  const loop = expanded ? [314, 141, 136, 64] : phone ? [188, 140, 132, 64] : [190, 153, 132, 64];
  const model = expanded ? [314, 17, 136, 64] : phone ? [188, 28, 132, 64] : [190, 29, 132, 64];
  const tools = expanded ? [106, 141, 136, 64] : phone ? [188, 252, 132, 64] : [20, 153, 132, 64];
  // Under Tools and as wide as it, so the two share their edges.
  const filesystem = expanded ? [80, 344, 188, 112] : phone ? [188, 350, 132, 112] : [20, 345, 132, 112];
  const history = phone ? [16, 140, 124, 64] : [360, 153, 132, 64];
  const store = phone ? [16, 360, 124, 88] : [360, 357, 132, 88];
  const cy = loop[1] + loop[3] / 2, rows = context[0] + context[2] / 2;
  const point = (key, [x, y]) => {
    if (key === "effect") return [filesystem[0] + filesystem[2] / 2, filesystem[1] + 74];
    if (key === "lost") return [rows, context[1] + context[3] / 2];
    if (y === 50 || y === 86) return [rows, phone ? context[1] - (y === 50 ? 98 : 42) : y - (expanded ? 32 : 28)];
    if (y >= 320) return [rows, y - 320 + session[1] + (expanded ? 22 : 0)];
    if (y > 112) return [rows, y + context[1] - 112];
    return [x, y];
  };
  const alias = id => id === "app" ? "loop" : expanded && id === "history" ? "detailMemory"
    : expanded && id === "store" ? "detailStore" : id;
  const names = list => [...new Set(list.map(alias))];
  // The app's process holds the Model Client, the Loop, Tools and Context, whose rows the overview magnifies at the
  // right and the expanded view draws in place; the Session store and the file system stand outside it, so closing
  // the app takes only what is inside.
  const process = expanded ? [90, 4, 936, 268] : phone ? [4, 8, 328, 320] : [8, 13, 496, 216];
  const parts = [
    { id: "app", label: "App", box: process, frame: true },
    { id: "model", label: "Model Client", box: model, kind: "node", as: "client" },
    { id: "loop", label: "Loop", box: loop, kind: "node", as: "loop" },
    { id: "tools", label: "Tools", box: tools, kind: "node", as: "tools" },
    { id: "output", label: "File System", box: filesystem, kind: "filesystem", body: filesystemLabel },
    { id: "detailMemory", label: "Context", box: context, kind: "record", as: "context" },
    { id: "detailStore", label: "Session", box: session, kind: "record", as: "session",
      ...(expanded ? { body: cylinder } : {}) },
  ];
  if (!expanded) parts.push(
    { id: "history", label: "Context", box: history, kind: "node", as: "context" },
    { id: "store", label: "Session", box: store, kind: "store", as: "session" },
  );
  // The home map's lines: the Loop saves each batch to Session, Context reads from Session, and the Loop uses
  // Context for each request. Saving leaves the app's outline, under the Loop, for the Session outside it.
  const saveTo = expanded ? [session[0], session[1] + session[3] / 2] : [store[0], store[1] + store[3] / 2];
  const saveX = loop[0] + loop[2] / 2;
  if (phone) return phoneScene(scene, { parts, model, loop, tools, filesystem, history, store, context, session,
    point, names });
  const lanes = [
    { id: "request", x: model[0] + model[2] / 2 - 12, from: loop[1], to: model[1] + model[3],
      label: "request", labelAt: [model[0] + 16, 119], of: "loop" },
    { id: "reply", x: model[0] + model[2] / 2 + 12, from: model[1] + model[3], to: loop[1],
      label: "response", labelAt: [model[0] + model[2] - 8, 119], of: "loop" },
    { id: "execute", y: cy - 12, from: loop[0], to: tools[0] + tools[2],
      label: "call", labelAt: [(loop[0] + tools[0] + tools[2]) / 2, cy - 22], of: "tools" },
    { id: "return", y: cy + 12, from: tools[0] + tools[2], to: loop[0],
      label: "result", labelAt: [(loop[0] + tools[0] + tools[2]) / 2, cy + 30], of: "tools" },
    { id: "read", y: cy, from: expanded ? context[0] : 360, to: loop[0] + loop[2],
      label: "use", labelAt: [expanded ? 501 : 341, cy - 10], of: "detailMemory" },
    { id: "save", d: `M${saveX} ${loop[1] + loop[3]}V${saveTo[1]}H${saveTo[0]}`,
      label: "save", labelAt: [saveX + 22, expanded ? 330 : 300], of: "loop" },
    { id: "write", x: tools[0] + tools[2] / 2, from: tools[1] + tools[3], to: filesystem[1],
      label: "write", labelAt: [tools[0] + tools[2] / 2 - 24, 280], of: "tools" },
    { id: "detailLoad", x: 786, from: session[1], to: context[1] + context[3],
      label: "load", labelAt: [812, (context[1] + context[3] + session[1]) / 2 + 5], of: "detailMemory" },
  ];
  if (!expanded) lanes.push(
    { id: "load", x: 426, from: 357, to: 217, label: "load", labelAt: [452, 300], of: "history" },
    { d: "M492 153L552 78M492 217L552 260", plain: true, of: "detailMemory" },
    { d: "M492 357L552 310M492 445L552 492", plain: true },
  );
  return placed(scene, { parts, lanes, effect: fileEntry(filesystem[2] - (expanded ? 32 : 24)), point, names });
}

// The scene with these parts and lines, its frames' things standing where `point` puts them.
const placed = (scene, { parts, lanes, effect, point, names, size = scene.size }) => ({ ...scene, size, parts, lanes,
  things: { ...scene.things, effect },
  stages: scene.stages.map(stage => ({ ...stage, ...(stage.off ? { off: names(stage.off) } : {}),
    frames: stage.frames.map(frame => Object.fromEntries(Object.entries(frame).map(([key, value]) => {
      if (["active", "off", "hide"].includes(key)) return [key, names(value)];
      if (["caption", "gate", "about"].includes(key)) return [key, value];
      return [key, value.at ? { ...value, at: point(key, value.at) } : value];
    }))) })) });

// A phone's lines: the Model Client's two over the Loop, the call and its result down to Tools and back, Tools
// writing the file under it, Context's use across to the Loop and its load up from Session, and the save down the
// gap between them; Session's rows load up into Context's panel over them.
function phoneScene(scene, { parts, model, loop, tools, filesystem, history, store, context, session, point, names }) {
  const mx = model[0] + model[2] / 2, tx = tools[0] + tools[2] / 2, hx = history[0] + history[2] / 2;
  const cy = loop[1] + loop[3] / 2, gap = (history[0] + history[2] + loop[0]) / 2, mid = context[0] + context[2] / 2;
  const lanes = [
    { id: "request", x: mx - 12, from: loop[1], to: model[1] + model[3], label: "request",
      labelAt: [mx - 44, (model[1] + model[3] + loop[1]) / 2 + 4], of: "loop" },
    { id: "reply", x: mx + 12, from: model[1] + model[3], to: loop[1], label: "response",
      labelAt: [mx + 46, (model[1] + model[3] + loop[1]) / 2 + 4], of: "loop" },
    { id: "execute", x: tx - 12, from: loop[1] + loop[3], to: tools[1], label: "call",
      labelAt: [tx - 32, (loop[1] + loop[3] + tools[1]) / 2 + 4], of: "tools" },
    { id: "return", x: tx + 12, from: tools[1], to: loop[1] + loop[3], label: "result",
      labelAt: [tx + 42, (loop[1] + loop[3] + tools[1]) / 2 + 4], of: "tools" },
    { id: "read", y: cy - 12, from: history[0] + history[2], to: loop[0], label: "use", labelAt: [gap, cy - 22],
      of: "detailMemory" },
    { id: "save", d: `M${loop[0]} ${cy + 12}H${gap}V${store[1] + store[3] / 2}H${store[0] + store[2]}`, label: "save",
      labelAt: [gap - 16, (history[1] + history[3] + store[1]) / 2 + 4], of: "loop" },
    { id: "write", x: tx, from: tools[1] + tools[3], to: filesystem[1], label: "write",
      labelAt: [tx - 26, (tools[1] + tools[3] + filesystem[1]) / 2 + 4], of: "tools" },
    { id: "load", x: hx, from: store[1], to: history[1] + history[3], label: "load",
      labelAt: [hx - 24, (history[1] + history[3] + store[1]) / 2 + 4], of: "history" },
    { id: "detailLoad", x: mid, from: session[1], to: context[1] + context[3], label: "load",
      labelAt: [mid + 26, (context[1] + context[3] + session[1]) / 2 + 4], of: "detailMemory" },
  ];
  return placed(scene, { parts, lanes, effect: fileEntry(filesystem[2] - 24), point, names,
    size: [336, session[1] + session[3]] });
}
