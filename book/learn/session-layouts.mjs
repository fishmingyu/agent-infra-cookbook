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

export function sessionLayout(scene, layout) {
  const expanded = layout === "expanded";
  const context = expanded ? [552, 82, 468, 182] : [552, 78, 468, 182];
  const session = expanded ? [552, 296, 468, 208] : [552, 310, 468, 182];
  // A node is wide enough for a part's mark and the longest name, Model Client.
  const loop = expanded ? [314, 141, 136, 64] : [190, 153, 132, 64];
  const model = expanded ? [314, 17, 136, 64] : [190, 29, 132, 64];
  const tools = expanded ? [106, 141, 136, 64] : [20, 153, 132, 64];
  // Under Tools and as wide as it, so the two share their edges.
  const filesystem = expanded ? [80, 344, 188, 112] : [20, 345, 132, 112];
  const cy = loop[1] + loop[3] / 2;
  const point = (key, [x, y]) => {
    if (key === "effect") return [filesystem[0] + filesystem[2] / 2, filesystem[1] + 74];
    if (key === "lost") return [786, context[1] + context[3] / 2];
    if (y === 50 || y === 86) return [786, y - (expanded ? 32 : 28)];
    if (y >= 320) return [786, y - (expanded ? 2 : 10)];
    if (y > 112) return [786, y + context[1] - 112];
    return [x, y];
  };
  const alias = id => id === "app" ? "loop" : expanded && id === "history" ? "detailMemory"
    : expanded && id === "store" ? "detailStore" : id;
  const names = list => [...new Set(list.map(alias))];
  // The app's process holds the Model Client, the Loop, Tools and Context, whose rows the overview magnifies at the
  // right and the expanded view draws in place; the Session store and the file system stand outside it, so closing
  // the app takes only what is inside.
  const process = expanded ? [90, 4, 936, 268] : [8, 13, 496, 216];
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
    { id: "history", label: "Context", box: [360, 153, 132, 64], kind: "node", as: "context" },
    { id: "store", label: "Session", box: [360, 357, 132, 88], kind: "store", as: "session" },
  );
  // The home map's lines: the Loop saves each batch to Session, Context reads from Session, and the Loop uses
  // Context for each request. Saving leaves the app's outline, under the Loop, for the Session outside it.
  const session0 = expanded ? null : [360, 357, 132, 88];
  const saveTo = expanded ? [session[0], session[1] + session[3] / 2] : [session0[0], session0[1] + session0[3] / 2];
  const saveX = loop[0] + loop[2] / 2;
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
  return { ...scene, parts, lanes, things: { ...scene.things, effect: fileEntry(filesystem[2] - (expanded ? 32 : 24)) },
    stages: scene.stages.map(stage => ({ ...stage, ...(stage.off ? { off: names(stage.off) } : {}),
      frames: stage.frames.map(frame => Object.fromEntries(Object.entries(frame).map(([key, value]) => {
        if (["active", "off", "hide"].includes(key)) return [key, names(value)];
        if (["caption", "gate", "about"].includes(key)) return [key, value];
        return [key, value.at ? { ...value, at: point(key, value.at) } : value];
      }))) })) };
}
