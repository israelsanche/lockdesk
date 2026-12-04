// ---- LockDesk widget (Scriptable) -------------------------------------------------
// Shows the 10-year yield, the Lock/Float call and the next big event.
// Widget parameter (optional): days until closing, then risk comfort. Examples: "30"  "14,cautious"  "45,flexible"
// risk comfort is one of: cautious, balanced, flexible
const DATA_URL = "__DATA_URL__";

function parseParam(raw) {
  const parts = String(raw || "").split(",").map(s => s.trim());
  const days = parseInt(parts[0], 10);
  const tol = ["cautious", "balanced", "flexible"].indexOf(parts[1]) >= 0 ? parts[1] : "balanced";
  return { days: days > 0 ? Math.min(120, days) : 30, tol: tol };
}

// Pure logic (no Scriptable APIs): easy to test.
function computeModel(data, param, now) {
  const adv = Engine.advise(data, { daysToClose: param.days, tolerance: param.tol }, now);
  const today = Engine.todayStr(now);
  const next = Engine.eventsWithin(data.events, today, 14, now).filter(e => e.impact === "high")[0] || null;
  const q = data.quotes.tnx;
  return {
    yield: q.price, changeBp: Math.round(q.change * 1000) / 10,
    decision: adv.decision, tone: adv.tone, days: param.days, stopLevel: adv.stopLevel,
    nextEvent: next ? { name: next.name.replace(/ \(.*\)/, ""), when: Engine.daysBetween(today, next.date), time: next.time } : null,
    lastClose: data.lastMarketDay, generatedAt: data.generatedAt
  };
}

async function loadData() {
  const fm = FileManager.local();
  const path = fm.joinPath(fm.documentsDirectory(), "lockdesk-data.json");
  try {
    const req = new Request(DATA_URL + "?t=" + Date.now());
    req.timeoutInterval = 15;
    const data = await req.loadJSON();
    if (!data || !data.quotes) throw new Error("bad data");
    fm.writeString(path, JSON.stringify(data));
    return { data: data, offline: false };
  } catch (e) {
    if (fm.fileExists(path)) return { data: JSON.parse(fm.readString(path)), offline: true };
    throw e;
  }
}

function dyn(light, dark) {
  try { return Color.dynamic(new Color(light), new Color(dark)); } catch (e) { return new Color(dark); }
}

function whenText(n, time) { return (n === 0 ? "today" : n === 1 ? "tomorrow" : "in " + n + "d") + " " + time + " ET"; }

async function build() {
  const widget = new ListWidget();
  const family = config.widgetFamily || "medium";
  const param = parseParam(args.widgetParameter);
  let m, offline = false;
  try {
    const r = await loadData(); offline = r.offline;
    m = computeModel(r.data, param, new Date());
  } catch (e) {
    widget.addText("LockDesk: no data yet").font = Font.boldSystemFont(14);
    widget.addText("Check DATA_URL in the script.").font = Font.systemFont(11);
    return widget;
  }
  const ink = dyn("#1A241F", "#EEE8D8"), muted = dyn("#55605A", "#A6AFA6");
  const toneColor = m.tone === "lock" ? dyn("#B4351C", "#FF9478") : m.tone === "soon" ? dyn("#9A5A06", "#F0B454") : dyn("#1D6A4C", "#6FD3A2");
  widget.backgroundColor = dyn("#F2ECDF", "#121A16");
  widget.url = DATA_URL.replace(/data\.json$/, "");
  widget.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);

  if (family === "accessoryInline") {
    widget.addText("10Y " + m.yield.toFixed(2) + "% · " + m.decision);
    return widget;
  }
  if (family === "accessoryRectangular" || family === "accessoryCircular") {
    const t1 = widget.addText(m.decision); t1.font = Font.boldSystemFont(14);
    const t2 = widget.addText("10Y " + m.yield.toFixed(2) + "% " + (m.changeBp >= 0 ? "+" : "") + m.changeBp + "bp"); t2.font = Font.systemFont(11);
    if (m.nextEvent && family === "accessoryRectangular") { const t3 = widget.addText(m.nextEvent.name + " " + (m.nextEvent.when === 0 ? "today" : "in " + m.nextEvent.when + "d")); t3.font = Font.systemFont(10); }
    return widget;
  }

  widget.setPadding(14, 16, 12, 16);
  const head = widget.addStack(); head.centerAlignContent();
  const title = head.addText("LOCKDESK"); title.font = Font.boldMonospacedSystemFont(10); title.textColor = muted;
  head.addSpacer();
  const age = head.addText((offline ? "offline · " : "") + "close " + m.lastClose.slice(5)); age.font = Font.monospacedSystemFont(9); age.textColor = muted;
  widget.addSpacer(6);

  const row = widget.addStack(); row.bottomAlignContent();
  const val = row.addText(m.yield.toFixed(2) + "%"); val.font = Font.boldSystemFont(family === "small" ? 26 : 32); val.textColor = ink;
  row.addSpacer(8);
  const chg = row.addText((m.changeBp > 0 ? "▲ " : m.changeBp < 0 ? "▼ " : "▬ ") + Math.abs(m.changeBp) + " bp"); chg.font = Font.monospacedSystemFont(11); chg.textColor = m.changeBp > 0 ? dyn("#B4351C", "#FF9478") : m.changeBp < 0 ? dyn("#1D6A4C", "#6FD3A2") : muted;
  const lbl = widget.addText("10-year yield"); lbl.font = Font.systemFont(10); lbl.textColor = muted;
  widget.addSpacer(8);

  const v = widget.addText(m.decision); v.font = Font.heavySystemFont(family === "small" ? 17 : 22); v.textColor = toneColor; v.minimumScaleFactor = 0.6;
  const sub = widget.addText("closing in " + m.days + " days"); sub.font = Font.monospacedSystemFont(10); sub.textColor = muted;
  if (family !== "small") {
    widget.addSpacer(6);
    if (m.nextEvent) { const ev = widget.addText("Next: " + m.nextEvent.name + " " + whenText(m.nextEvent.when, m.nextEvent.time)); ev.font = Font.systemFont(11); ev.textColor = ink; ev.lineLimit = 2; }
    const disc = widget.addText("Not financial advice. Delayed data."); disc.font = Font.systemFont(8); disc.textColor = muted;
  }
  return widget;
}

if (typeof config !== "undefined" && typeof ListWidget !== "undefined") {
  const w = await build();
  if (config.runsInWidget) Script.setWidget(w); else await w.presentMedium();
  Script.complete();
}
