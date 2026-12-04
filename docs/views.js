/* LockDesk views and router. Depends on app.js helpers (window.__LD) and engine.js. */
(function () {
  "use strict";
  var L = window.__LD, E = L.E, el = L.el, $ = L.$, state = L.state, esc = L.esc;
  var ET = "America/New_York";

  function stampHTML(v, extra) {
    return '<div class="stamp tone-' + v.tone + '" role="img" aria-label="Verdict: ' + esc(v.decision) + '">' + esc(v.decision) +
      '<small>' + esc(extra || "") + '</small></div>';
  }

  /* ---------------- TODAY ---------------- */
  function renderToday(root) {
    L.resetCleanup();
    var d = state.data, q = d.quotes;
    var v = E.advise(d, { daysToClose: state.quickDays, tolerance: "balanced" });
    var pm = d.pmms;
    var tiles = '';
    tiles += tile("10-Year Treasury yield", q.tnx.price.toFixed(2) + "%", L.arrow(q.tnx.change) + Math.abs(q.tnx.change * 100).toFixed(1) + " bp on the day", L.dirClass(q.tnx.change, true), "Main guide for mortgage rates. Higher is worse for borrowers.");
    tiles += tile("MBS proxy fund (MBB)", "$" + q.mbb.price.toFixed(2), L.arrow(q.mbb.change) + Math.abs(q.mbb.changePct).toFixed(2) + "% on the day", L.dirClass(q.mbb.change, false), "Mortgage bond prices. Lower price means higher rates.");
    if (pm) tiles += tile("30-yr average (weekly survey)", pm.rate30.toFixed(2) + "%", pm.prevRate30 != null ? L.arrow(pm.rate30 - pm.prevRate30) + Math.abs(pm.rate30 - pm.prevRate30).toFixed(2) + " pts vs prior week" : "", pm.prevRate30 != null ? L.dirClass(pm.rate30 - pm.prevRate30, true) : "flat", "Freddie Mac survey, week of " + L.shortDate(pm.date) + ". Not a lender quote.");
    else if (d.curve) { var r = d.curve.latest.rates; tiles += tile("10-yr minus 2-yr spread", E.bp(r["10Y"] - r["2Y"]) + " bp", "", "flat", "Shape of the yield curve."); }

    root.innerHTML =
      '<section class="card reveal verdict" style="animation-delay:.02s"><div id="vstamp">' + stampHTML(v, "Closing in " + state.quickDays + " days") + '</div>' +
      '<div><div class="eyebrow">Quick read, balanced risk</div><p><strong id="vact">' + esc(v.action) + '</strong></p>' +
      '<div class="slider"><label for="qd">Days until closing</label><input id="qd" type="range" min="1" max="60" value="' + state.quickDays + '"><output id="qdo">' + state.quickDays + '</output></div>' +
      '<p class="note" style="margin-top:8px">Want it tailored? Open the <a href="#/advisor">Advisor</a> for your rate, loan and risk comfort.</p></div></section>' +
      '<div class="grid g3 reveal" style="margin-top:16px;animation-delay:.1s">' + tiles + '</div>' +
      '<div class="grid g2" style="margin-top:16px">' +
      '<section class="card reveal" style="animation-delay:.16s"><div class="head"><h2>10-year yield</h2><div class="seg" role="group" aria-label="Chart range" id="rng"></div></div><div id="c1"></div><div id="t1"></div></section>' +
      '<section class="card reveal" style="animation-delay:.22s"><h2>What is moving rates</h2><div class="insight" id="ins"></div></section></div>' +
      '<div class="grid g2" style="margin-top:16px">' +
      '<section class="card reveal flat" style="animation-delay:.28s"><h2>Coming up</h2><ul class="events" id="evs"></ul><p class="note">' + esc(d.eventsNote) + '</p></section>' +
      '<section class="card reveal flat" style="animation-delay:.34s"><h2>Treasury yield curve</h2><div id="c2"></div><div class="legend" id="lg2"></div><div id="t2"></div></section></div>';

    $("#qd").addEventListener("input", function (e) {
      state.quickDays = +e.target.value; $("#qdo").textContent = state.quickDays;
      var nv = E.advise(d, { daysToClose: state.quickDays, tolerance: "balanced" });
      $("#vstamp").innerHTML = stampHTML(nv, "Closing in " + state.quickDays + " days"); $("#vact").textContent = nv.action;
      var st = $("#vstamp .stamp"); if (st) st.style.animation = "none";
    });

    ["5D", "1M", "3M", "1Y"].forEach(function (k) {
      var b = el("button", { type: "button", text: k, "aria-pressed": String(state.range === k) });
      b.addEventListener("click", function () { state.range = k; drawMain(); [].forEach.call($("#rng").children, function (c) { c.setAttribute("aria-pressed", String(c.textContent === k)); }); });
      $("#rng").appendChild(b);
    });
    drawMain(); drawCurve();
    cleanup(function () { drawMain(); drawCurve(); });

    var ins = $("#ins"); E.insight(d).forEach(function (s) { ins.appendChild(el("div", {}, [el("h3", { text: s.title }), el("p", { text: s.text })])); });
    var evs = $("#evs"), today = E.todayStr(), list = E.eventsWithin(d.events, today, 45).slice(0, 7);
    if (!list.length) evs.appendChild(el("li", { "class": "empty", text: "No major releases scheduled in the next 45 days." }));
    list.forEach(function (e) {
      var n = E.daysBetween(today, e.date);
      evs.appendChild(el("li", {}, [el("div", { "class": "when", text: L.relDay(n) }),
        el("div", {}, [el("div", { "class": "nm", text: e.name }), el("div", { "class": "sub", text: L.shortDate(e.date) + " · " + e.time + " ET" })]),
        el("span", { "class": "badge " + e.impact, text: e.impact === "high" ? "High" : "Medium" })]));
    });
  }
  function tile(lbl, val, chg, cls, note) {
    return '<div class="card flat q"><span class="lbl">' + esc(lbl) + '</span><span class="val">' + esc(val) + '</span><span class="chg ' + cls + '">' + esc(chg) + '</span><span class="note">' + esc(note) + '</span></div>';
  }
  var cleanupFns = [];
  function cleanup(fn) { cleanupFns.push(L.onResize(fn)); }

  function drawMain() {
    var d = state.data, host = $("#c1"); if (!host) return;
    var pts, labels = [], ticks = [], rows = [];
    if (state.range === "5D") {
      var id = d.intraday.tnx; pts = id.map(function (p, i) { return [i, p[1]]; });
      var lastDay = "";
      id.forEach(function (p, i) {
        var dt = new Date(p[0] * 1000);
        var day = dt.toLocaleDateString("en-US", { weekday: "short", timeZone: ET });
        labels.push(day + " " + dt.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: ET }) + " ET");
        if (day !== lastDay) { ticks.push({ i: i, label: day }); lastDay = day; }
      });
      rows = id.slice(-8).map(function (p, i) { return [labels[id.length - 8 + i], L.fmt2(p[1]) + "%"]; });
    } else {
      var N = { "1M": 22, "3M": 64, "1Y": 260 }[state.range], h = d.history, s = Math.max(0, h.dates.length - N);
      var dates = h.dates.slice(s), vals = h.tnx.slice(s);
      pts = vals.map(function (v, i) { return [i, v]; }); labels = dates.map(L.shortDate);
      for (var k = 0; k < 5; k++) { var i = Math.round(k * (dates.length - 1) / 4); ticks.push({ i: i, label: L.shortDate(dates[i]) }); }
      rows = dates.slice(-8).map(function (dt, i) { return [L.shortDate(dt), L.fmt2(vals[vals.length - 8 + i]) + "%"]; });
    }
    L.lineChart(host, { series: [{ name: "10-year yield", pts: pts }], labels: labels, xTicks: ticks, area: true,
      label: "Line chart of the 10-year Treasury yield, range " + state.range, yFmt: function (v, tip) { return v.toFixed(2) + "%"; }, height: 230 });
    var t = $("#t1"); t.innerHTML = ""; t.appendChild(L.tableFor(["Time", "Yield"], rows));
  }

  function drawCurve() {
    var d = state.data, host = $("#c2"); if (!host) return;
    if (!d.curve) { host.innerHTML = '<p class="empty">Yield curve data is unavailable right now.</p>'; return; }
    var keys = Object.keys(d.curve.latest.rates), a = d.curve.latest, b = d.curve.previous;
    var series = [];
    if (b) series.push({ name: L.shortDate(b.date), pts: keys.map(function (k, i) { return [i, b.rates[k]]; }), color: "var(--muted)", dash: true });
    series.push({ name: L.shortDate(a.date), pts: keys.map(function (k, i) { return [i, a.rates[k]]; }), color: "var(--ink)" });
    series.reverse();     // latest first so the tooltip anchors on it
    L.lineChart(host, { series: series, labels: keys.map(function (k) { return k + " maturity"; }),
      xTicks: [0, 2, 4, 6, 8, 10].filter(function (i) { return i < keys.length; }).map(function (i) { return { i: i, label: keys[i] }; }),
      label: "Yield curve, latest day versus prior day", yFmt: function (v) { return v.toFixed(2) + "%"; }, height: 200 });
    var lg = $("#lg2"); lg.innerHTML = '<span>Latest (' + esc(L.shortDate(a.date)) + ')</span>' + (b ? '<span class="dash">Prior day (' + esc(L.shortDate(b.date)) + ')</span>' : "");
    var t = $("#t2"); t.innerHTML = ""; t.appendChild(L.tableFor(["Maturity", "Latest", "Prior"], keys.map(function (k) { return [k, L.fmt2(a.rates[k]) + "%", b ? L.fmt2(b.rates[k]) + "%" : "n/a"]; })));
  }

  /* ---------------- OUTLOOK ---------------- */
  function renderOutlook(root) {
    var d = state.data, o = d.outlook, bt = d.backtest;
    var names = { momentum5d: "5-day momentum", vsMA20: "Vs 20-day average", momentum20d: "20-day momentum", mbsConfirm: "MBS fund agrees" };
    var rows = "", sig = "";
    ["1", "3", "5"].forEach(function (h) {
      var p = o.horizons[h].pUp;
      rows += '<div class="prob"><span class="d">' + h + (h === "1" ? " day" : " days") + '</span><div class="bar" role="img" aria-label="' + Math.round(p * 100) + ' percent chance the yield is higher"><div class="fill" style="left:0;width:' + (p * 100) + '%"></div><div class="mid"></div></div><b>' + Math.round(p * 100) + '%</b></div>';
    });
    Object.keys(o.signals).forEach(function (k) {
      var z = Math.max(-3, Math.min(3, o.signals[k])), pos = (z + 3) / 6 * 100, left = z >= 0 ? 50 : pos, w = Math.abs(pos - 50);
      sig += '<div class="sig"><span>' + names[k] + '</span><div class="bar"><div class="tick"></div><div class="dot" style="left:' + left + '%;width:' + w + '%"></div></div><b>' + (o.signals[k] > 0 ? "+" : "") + o.signals[k].toFixed(1) + '</b></div>';
    });
    var any = false, trs = "";
    ["1", "3", "5"].forEach(function (h) {
      var b = bt[h], better = b.callHitRate > b.alwaysSameDirectionHitRate; if (better) any = true;
      trs += '<tr><td>' + h + (h === "1" ? " day" : " days") + '</td><td>' + b.testDays + '</td><td>' + Math.round(b.callCoverage * 100) + '%</td><td>' + (b.callHitRate * 100).toFixed(1) + '%</td><td>' + (b.alwaysSameDirectionHitRate * 100).toFixed(1) + '%</td><td>' + (better ? "Yes" : "No") + '</td></tr>';
    });
    var verdictText = any ? "On at least one horizon the method edged past simple guessing in testing. The margin is small, so treat it as a nudge."
      : "In testing, this method did not beat simply guessing the more common direction. That is normal: short-term rate moves are mostly unpredictable. Treat the reading below as context, not a forecast.";

    root.innerHTML =
      '<section class="card reveal"><div class="eyebrow">Trend outlook · as of ' + esc(L.shortDate(o.asOfDate)) + ' close</div>' +
      '<h1 style="margin:6px 0 4px">' + esc(o.bucketName) + '</h1>' +
      '<p style="margin:0">Chance the 10-year yield is <strong>higher</strong> than today after:</p>' + rows +
      '<p class="note">Based on how often yields were higher after days that looked like today (' + o.horizons["5"].samples + ' similar days for 5 days ahead). The bar line at the middle is 50%, a coin flip. A typical 1-sigma move is about ±' + o.horizons["1"].rangeBp + ' bp in a day and ±' + o.horizons["5"].rangeBp + ' bp in a week.</p></section>' +
      '<div class="grid g2" style="margin-top:16px">' +
      '<section class="card reveal flat" style="animation-delay:.1s"><h2>What the reading is made of</h2><p class="note">Each signal is scaled by recent volatility. Right of center pushes rates up, left pushes them down. They are averaged with equal weights; nothing is tuned to the past.</p><div class="signals">' + sig + '</div></section>' +
      '<section class="card reveal flat" style="animation-delay:.16s"><h2>Honest track record</h2><div class="callout"><strong>' + esc(verdictText) + '</strong></div>' +
      '<table style="margin-top:12px"><thead><tr><th>Horizon</th><th>Days tested</th><th>Calls made</th><th>Method right</th><th>Always same guess</th><th>Beat it?</th></tr></thead><tbody>' + trs + '</tbody></table>' +
      '<p class="note" style="margin-top:10px">Replayed day by day over the last ' + bt["5"].testDays + ' trading days using only information available on each date. A call is made only when the odds are at least 53/47.</p></section></div>' +
      '<section class="card reveal flat" style="margin-top:16px;animation-delay:.22s"><h2>How it works</h2><p class="note">' + esc(d.outlookMethod) + ' Scheduled events (jobs, CPI, Fed) can overwhelm any trend, so the advisor adds event risk on top. Data comes from free feeds that are about 15 minutes delayed, so this is not live lender pricing.</p></section>';
  }

  window.__LD.views = { today: renderToday, outlook: renderOutlook };
  window.__LD.resetCleanup = function () { cleanupFns.forEach(function (f) { f(); }); cleanupFns = []; };
})();
