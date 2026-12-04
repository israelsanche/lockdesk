/* LockDesk: advisor, locks, router and data loading. */
(function () {
  "use strict";
  var L = window.__LD, E = L.E, el = L.el, $ = L.$, state = L.state, esc = L.esc;

  function stampHTML(v, extra) {
    return '<div class="stamp tone-' + v.tone + '" role="img" aria-label="Verdict: ' + esc(v.decision) + '">' + esc(v.decision) + '<small>' + esc(extra || "") + '</small></div>';
  }
  function num(v) { var n = parseFloat(v); return isFinite(n) && n > 0 ? n : null; }

  /* ---------------- ADVISOR ---------------- */
  function renderAdvisor(root) {
    L.resetCleanup();
    var a = state.adv, today = E.todayStr();
    root.innerHTML =
      '<div class="grid g2"><section class="card reveal"><div class="eyebrow">Step 1</div><h2>Tell me about your loan</h2>' +
      '<form class="f" id="af" autocomplete="off" onsubmit="return false">' +
      '<label class="fld">Days until closing<input id="a-days" type="number" inputmode="numeric" min="1" max="120" step="1" value="' + a.days + '"></label>' +
      '<label class="fld">...or pick the closing date<input id="a-date" type="date" min="' + today + '" value="' + E.addDays(today, a.days) + '"></label>' +
      '<fieldset style="border:0;padding:0;margin:0"><legend class="fld" style="font-weight:600;font-size:.9rem;margin-bottom:5px">How much risk can you accept?</legend><div class="radios" id="a-tol">' +
      [["cautious", "Lock early"], ["balanced", "Balanced"], ["flexible", "Can float"]].map(function (t) {
        return '<label><input type="radio" name="tol" value="' + t[0] + '"' + (a.tol === t[0] ? " checked" : "") + '><span>' + t[1] + '</span></label>';
      }).join("") + '</div></fieldset>' +
      '<label class="fld">Your quoted rate (%) <span class="h">Optional. Lets me show dollar impact.</span><input id="a-rate" type="number" inputmode="decimal" step="0.125" min="1" max="15" placeholder="e.g. 6.875" value="' + esc(a.rate) + '"></label>' +
      '<label class="fld">Loan amount ($) <span class="h">Optional.</span><input id="a-loan" type="number" inputmode="numeric" step="1000" min="10000" placeholder="e.g. 400000" value="' + esc(a.loan) + '"></label>' +
      '</form></section><section class="card reveal" style="animation-delay:.1s" id="ares" aria-live="polite"></section></div>';

    function sync(src) {
      a.tol = ($("#a-tol input:checked") || {}).value || "balanced";
      a.rate = $("#a-rate").value; a.loan = $("#a-loan").value;
      if (src === "date") { var n = E.daysBetween(today, $("#a-date").value || today); if (n >= 1) { a.days = n; $("#a-days").value = n; } }
      else if (src === "days") { var d = Math.round(+$("#a-days").value); if (d >= 1) { a.days = Math.min(120, d); $("#a-date").value = E.addDays(today, a.days); } }
      draw();
    }
    ["a-days", "a-rate", "a-loan"].forEach(function (id) { $("#" + id).addEventListener("input", function () { sync(id === "a-days" ? "days" : ""); }); });
    $("#a-date").addEventListener("input", function () { sync("date"); });
    [].forEach.call(document.querySelectorAll("#a-tol input"), function (r) { r.addEventListener("change", function () { sync(""); }); });
    draw();

    function draw() {
      var rate = num(a.rate), loan = num(a.loan);
      var v = E.advise(state.data, { daysToClose: a.days, tolerance: a.tol, rate: rate, loan: loan });
      var box = $("#ares"), h = '<div class="eyebrow">Step 2</div><div class="verdict" style="margin-top:8px"><div>' + stampHTML(v, "Closing in " + a.days + " days") + '</div><div><p><strong>' + esc(v.action) + '</strong></p></div></div>';
      var usedRate = rate || (state.data.pmms && state.data.pmms.rate30);
      var wk = usedRate && loan ? E.pmt(usedRate + v.weeklyRangeBp / 100, 30, loan) - E.pmt(usedRate, 30, loan) : null;
      h += '<div class="kv"><div><b>' + v.score + ' / 100</b><span>Lock urgency</span></div>' +
        '<div><b>±' + v.weeklyRangeBp + ' bp</b><span>Typical weekly swing in the 10-year</span></div>' +
        '<div><b>' + v.stopLevel.toFixed(2) + '%</b><span>Safety trigger (10-year close)</span></div>' +
        (v.eighthPayment != null ? '<div><b>$' + Math.round(v.eighthPayment).toLocaleString("en-US") + '/mo</b><span>Cost of each 0.125% rate rise' + (rate ? "" : " (at survey rate)") + '</span></div>' : '') +
        (wk != null ? '<div><b>$' + Math.round(wk).toLocaleString("en-US") + '/mo</b><span>If a typical weekly swing goes against you</span></div>' : '') + '</div>';
      h += '<h3 style="margin-top:18px">Why</h3><ul class="reasons">' + v.reasons.map(function (r) { return "<li>" + esc(r) + "</li>"; }).join("") + '</ul>';
      if (v.upcoming.length) h += '<h3 style="margin-top:16px">Events before you close</h3><ul class="events">' + v.upcoming.slice(0, 6).map(function (e) {
        return '<li><div class="when">' + esc(L.shortDate(e.date)) + '</div><div><div class="nm">' + esc(e.name) + '</div><div class="sub">' + esc(e.time) + ' ET</div></div><span class="badge ' + e.impact + '">' + (e.impact === "high" ? "High" : "Medium") + '</span></li>';
      }).join("") + '</ul>';
      h += '<p class="note" style="margin-top:14px">Mortgage rates usually follow the 10-year yield but not one for one, and your lender may reprice at different times of day. Ask your loan officer how they price and what a lock costs.</p>';
      box.innerHTML = h;
    }
  }

  /* ---------------- LOCKS ---------------- */
  var KEY = "ld.locks.v1", locks = [];
  function saveLocks() { return L.store.set(KEY, locks); }
  function ics(lk) {
    var stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
    function d8(s) { return s.replace(/-/g, ""); }
    function ev(uid, date, title, desc, alarmDays) {
      var end = E.addDays(date, 1);
      return ["BEGIN:VEVENT", "UID:" + uid + "@lockdesk", "DTSTAMP:" + stamp, "DTSTART;VALUE=DATE:" + d8(date), "DTEND;VALUE=DATE:" + d8(end),
        "SUMMARY:" + title, "DESCRIPTION:" + desc, "BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:" + title, "TRIGGER:-PT" + (alarmDays * 24) + "H", "END:VALARM", "END:VEVENT"].join("\r\n");
    }
    var name = String(lk.label).replace(/[\r\n,;]/g, " ");
    return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//LockDesk//EN",
      ev(lk.id + "-a", E.addDays(lk.expiry, -5), "Rate lock expires in 5 days: " + name, "Check closing timeline and ask about an extension.", 0),
      ev(lk.id + "-b", lk.expiry, "Rate lock EXPIRES today: " + name, "Confirm closing or extension with your loan officer.", 0),
      "END:VCALENDAR"].join("\r\n");
  }
  function download(name, text, type) {
    var a = el("a", { href: URL.createObjectURL(new Blob([text], { type: type })), download: name });
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  function renderLocks(root) {
    L.resetCleanup();
    var today = E.todayStr();
    root.innerHTML =
      '<div class="grid g2"><section class="card reveal"><div class="eyebrow">Track</div><h2>My locks</h2><div id="ll"><p class="empty">Loading…</p></div></section>' +
      '<section class="card reveal flat" style="animation-delay:.1s"><h2>Add a lock</h2>' +
      '<form class="f" id="lf" onsubmit="return false" autocomplete="off">' +
      '<label class="fld">Name<input id="l-name" type="text" maxlength="40" placeholder="e.g. 12 Oak Street purchase"></label>' +
      '<label class="fld">Locked rate (%)<input id="l-rate" type="number" step="0.125" min="1" max="15" inputmode="decimal"></label>' +
      '<label class="fld">Loan amount ($) <span class="h">Optional</span><input id="l-loan" type="number" step="1000" min="0" inputmode="numeric"></label>' +
      '<label class="fld">Lock date<input id="l-lock" type="date" value="' + today + '"></label>' +
      '<label class="fld">Lock expires<input id="l-exp" type="date" value="' + E.addDays(today, 30) + '"></label>' +
      '<label class="fld">Expected closing<input id="l-close" type="date" value="' + E.addDays(today, 25) + '"></label>' +
      '<p class="note" id="l-err" role="alert" style="color:var(--up);min-height:1.2em"></p>' +
      '<button class="btn" type="submit" id="l-add">Add lock</button></form>' +
      '<p class="note" style="margin-top:10px">Saved on this device only. Use the calendar button on a lock to add expiry reminders to iPhone or Mac Calendar.</p></section></div>';
    $("#l-add").addEventListener("click", function () {
      var name = $("#l-name").value.trim(), rate = num($("#l-rate").value), loc = $("#l-lock").value, exp = $("#l-exp").value, cl = $("#l-close").value, err = $("#l-err");
      if (!name) { err.textContent = "Give the lock a name."; return; }
      if (!rate) { err.textContent = "Enter the locked rate."; return; }
      if (!loc || !exp || !cl) { err.textContent = "Fill in all three dates."; return; }
      if (exp < loc) { err.textContent = "The expiry date is before the lock date."; return; }
      err.textContent = "";
      locks.push({ id: "l" + Date.now(), label: name, rate: rate, loan: num($("#l-loan").value), lockDate: loc, expiry: exp, closing: cl });
      saveLocks().then(drawLocks); $("#l-name").value = "";
    });
    L.store.get(KEY).then(function (v) { locks = Array.isArray(v) ? v : []; drawLocks(); });
  }
  function drawLocks() {
    var host = $("#ll"); if (!host) return;
    host.innerHTML = "";
    if (!locks.length) { host.appendChild(el("p", { "class": "empty", text: "No locks yet. Add one to see days left, expiry warnings and how the market has moved since you locked." })); return; }
    var today = E.todayStr(), h = state.data.history;
    locks.slice().sort(function (a, b) { return a.expiry < b.expiry ? -1 : 1; }).forEach(function (lk) {
      var dExp = E.daysBetween(today, lk.expiry), pill, cls;
      if (dExp < 0) { pill = "Expired " + (-dExp) + " day" + (dExp === -1 ? "" : "s") + " ago"; cls = "bad"; }
      else if (lk.closing > lk.expiry) { pill = "Closing is after expiry: extension likely"; cls = "bad"; }
      else if (dExp <= 5) { pill = dExp + " day" + (dExp === 1 ? "" : "s") + " left: expiring soon"; cls = "warn"; }
      else { pill = dExp + " days left"; cls = "ok"; }
      var idx = -1; for (var i = 0; i < h.dates.length; i++) if (h.dates[i] <= lk.lockDate) idx = i;
      var since = "";
      if (idx >= 0 && lk.lockDate >= h.dates[0]) {
        var dlt = (h.tnx[h.tnx.length - 1] - h.tnx[idx]) * 100;
        since = Math.abs(dlt) < 1 ? "The 10-year yield is about where it was when you locked." :
          dlt > 0 ? "The 10-year yield is " + dlt.toFixed(0) + " bp higher than when you locked: your lock is protecting you." : "The 10-year yield is " + (-dlt).toFixed(0) + " bp lower than when you locked: the market has improved since, but a lock is a commitment.";
      }
      var row = el("div", { "class": "lock" }, [
        el("div", { "class": "row" }, [el("strong", { text: lk.label }), el("span", { "class": "pill " + cls, text: pill })]),
        el("div", { "class": "note", text: lk.rate.toFixed(3).replace(/0$/, "") + "%" + (lk.loan ? " on $" + Math.round(lk.loan).toLocaleString("en-US") : "") + " · locked " + L.shortDate(lk.lockDate) + " · expires " + L.shortDate(lk.expiry) + " · closing " + L.shortDate(lk.closing) })]);
      if (since) row.appendChild(el("div", { "class": "note", text: since + " (10-year is a proxy, not your lender's pricing.)" }));
      var acts = el("div", { "class": "actions" });
      var cal = el("button", { "class": "btn alt sm", type: "button", text: "Add reminders to Calendar" });
      cal.addEventListener("click", function () { download("lock-" + lk.id + ".ics", ics(lk), "text/calendar"); });
      var rm = el("button", { "class": "btn alt sm", type: "button", text: "Remove" });
      rm.addEventListener("click", function () { if (confirm("Remove \"" + lk.label + "\"?")) { locks = locks.filter(function (x) { return x.id !== lk.id; }); saveLocks().then(drawLocks); } });
      acts.appendChild(cal); acts.appendChild(rm); row.appendChild(acts); host.appendChild(row);
    });
  }

  /* ---------------- ROUTER + DATA ---------------- */
  var V = L.views; V.advisor = renderAdvisor; V.locks = renderLocks;

  var checkedAt = null, note = "";
  function ago(ms) {
    var m = Math.max(0, Math.round(ms / 60000));
    return m < 1 ? "just now" : m < 60 ? m + " min ago" : m < 2880 ? Math.round(m / 60) + " h ago" : Math.round(m / 1440) + " days ago";
  }
  function etStamp(iso) {
    return new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }) + " ET";
  }
  function marketLikelyOpen() {
    var p = {}; new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date()).forEach(function (x) { p[x.type] = x.value; });
    var mins = +p.hour * 60 + +p.minute;
    return p.weekday !== "Sat" && p.weekday !== "Sun" && mins >= 570 && mins <= 960;
  }
  function freshLabel() {
    var d = state.data, f = $("#fresh"); if (!d) return;
    var age = Date.now() - Date.parse(d.generatedAt), mins = age / 60000;
    var stale = marketLikelyOpen() ? mins > 120 : mins > 4320;
    var lines = [d.quoteTime ? "Quote " + etStamp(d.quoteTime) : "Last close " + L.shortDate(d.lastMarketDay),
                 "Data fetched " + ago(age)];
    if (d.liveMerged) lines.push("Live quotes · outlook as of " + L.shortDate(d.outlook.asOfDate) + " data");
    if (checkedAt) lines.push("Checked " + checkedAt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit", timeZoneName: "short" }));
    if (note) lines.push(note);
    lines.push(marketLikelyOpen() ? "Auto-refresh: every minute" : "Market closed: auto-refresh paused");
    if (stale) lines.push("Data may be old");
    f.textContent = "";
    lines.forEach(function (l, i) { if (i) f.appendChild(document.createElement("br")); f.appendChild(document.createTextNode(l)); });
    f.classList.toggle("stale", stale);
  }
  function route() {
    if (!state.data) return;
    var v = (location.hash.replace(/^#\/?/, "") || "today").split("?")[0]; if (!V[v]) v = "today";
    state.view = v;
    [].forEach.call(document.querySelectorAll("#tabs a"), function (a) { if (a.dataset.v === v) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
    V[v]($("#view"));
  }
  // The ?t= value makes every request unique, so the browser and the site's 10-minute cache
  // both hand back the newest published data.json.
  function sources() { return ["data.json?t=" + Date.now()]; }
  function getJson(u) {
    var ac = new AbortController(), to = setTimeout(function () { ac.abort(); }, 12000);
    return fetch(u, { cache: "no-store", signal: ac.signal }).then(function (r) {
      clearTimeout(to); if (!r.ok) throw new Error("HTTP " + r.status); return r.json();
    });
  }
  function fetchLatest() {
    return Promise.allSettled(sources().map(getJson)).then(function (rs) {
      var ok = rs.filter(function (r) { return r.status === "fulfilled" && r.value && r.value.quotes; }).map(function (r) { return r.value; });
      if (!ok.length) throw new Error("could not reach the data files");
      ok.sort(function (a, b) { return Date.parse(b.generatedAt) - Date.parse(a.generatedAt); });
      return ok[0];
    });
  }
  // ---- live quotes (optional): a small function that fetches fresh prices on request
  function liveUrl() { return String(window.LOCKDESK_LIVE_URL || "").trim(); }
  function mergeLive(base, live) {
    var d = JSON.parse(JSON.stringify(base));
    Object.keys(live.quotes).forEach(function (k) { d.quotes[k] = live.quotes[k]; });
    if (live.intraday) ["tnx", "mbb"].forEach(function (k) { if (live.intraday[k] && live.intraday[k].length) d.intraday[k] = live.intraday[k]; });
    d.quoteTime = live.quoteTime; d.generatedAt = live.generatedAt; d.liveMerged = true;
    var h = d.history, n = h.dates.length, day = E.todayStr(new Date(live.quoteTime));
    var vm = live.quotes.vmbs ? live.quotes.vmbs.price : h.vmbs[n - 1];
    if (day > h.dates[n - 1]) { h.dates.push(day); h.tnx.push(live.quotes.tnx.price); h.mbb.push(live.quotes.mbb.price); h.vmbs.push(vm); }
    else if (day === h.dates[n - 1]) { h.tnx[n - 1] = live.quotes.tnx.price; h.mbb[n - 1] = live.quotes.mbb.price; h.vmbs[n - 1] = vm; }
    d.lastMarketDay = h.dates[h.dates.length - 1];
    return d;
  }
  // Published data and (if configured) live quotes together. The outlook always comes from the published file.
  function getLatest() {
    var u = liveUrl();
    return Promise.allSettled([fetchLatest(), u ? getJson(u) : Promise.reject(new Error("not configured"))]).then(function (rs) {
      var pub = rs[0].status === "fulfilled" ? rs[0].value : state.data, live = rs[1].status === "fulfilled" ? rs[1].value : null;
      if (!pub) throw rs[0].reason;
      var out = { data: pub, live: false, liveNote: "" };
      if (!u) return out;
      if (!live || !live.quotes || !live.quotes.tnx || !live.quotes.mbb) { out.liveNote = "Live feed unavailable; showing published data"; return out; }
      if (pub.quoteTime && Date.parse(live.quoteTime) < Date.parse(pub.quoteTime)) { out.liveNote = "Live feed had nothing newer than the published data"; return out; }
      out.data = mergeLive(pub, live); out.live = true; return out;
    });
  }
  function load(quiet) {
    return getLatest().then(function (r) {
      var data = r.data;
      if (quiet && state.data && Date.parse(state.data.generatedAt) > Date.parse(data.generatedAt)) return;
      state.data = data; freshLabel();
      if (!quiet) route(); else if (state.view === "today" || state.view === "outlook") route();
    }).catch(function (e) {
      if (quiet) return;
      var box = $("#view"); box.innerHTML = "";
      var err = el("div", { "class": "error", role: "alert" }, [el("p", { text: "Could not load market data (" + e.message + ")." })]);
      var b = el("button", { "class": "btn", type: "button", text: "Try again" }); b.addEventListener("click", function () { box.innerHTML = '<div class="loading">Loading market data…</div>'; load(false); });
      err.appendChild(b); box.appendChild(err); $("#fresh").textContent = "Offline";
    });
  }
  function manualRefresh() {
    var b = $("#rf"); if (!b || b.disabled) return;
    b.disabled = true; b.textContent = "Refreshing…";
    var beforeG = state.data ? Date.parse(state.data.generatedAt) : 0, beforeQ = state.data ? state.data.quoteTime : null;
    getLatest().then(function (r) {
      var data = r.data;
      if (Date.parse(data.generatedAt) >= beforeG) state.data = data; else data = state.data;
      checkedAt = new Date();
      if (r.live) note = data.quoteTime !== beforeQ ? "Live quotes updated" : "Live quotes checked: no newer trades yet";
      else if (r.liveNote) note = r.liveNote;
      else note = Date.parse(data.generatedAt) > beforeG ? "Updated with newer data" : "Already the newest published data";
      freshLabel();
      $("#view").classList.add("noanim");
      if (state.view === "locks") drawLocks(); else route();
    }).catch(function (e) {
      checkedAt = new Date(); note = "Refresh failed: " + e.message; freshLabel();
    }).then(function () { b.disabled = false; b.textContent = "Refresh now"; });
  }
  $("#rf").addEventListener("click", manualRefresh);
  setInterval(freshLabel, 30000);
  window.addEventListener("hashchange", function () { $("#view").classList.remove("noanim"); route(); window.scrollTo(0, 0); });
  load(false);
  // ---- auto-refresh: every minute while the U.S. market is open and this tab is visible;
  // every 10 minutes otherwise (picks up the scheduled data files). Never redraws while you type or drag.
  var autoBusy = false;
  function userIsEditing() { var a = document.activeElement; return !!(a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)); }
  function autoRefresh() {
    if (autoBusy || document.hidden || !state.data) return;
    autoBusy = true;
    var beforeQ = state.data.quoteTime, beforeG = Date.parse(state.data.generatedAt);
    getLatest().then(function (r) {
      var data = r.data;
      checkedAt = new Date();
      var changed = data.quoteTime !== beforeQ || (Date.parse(data.generatedAt) > beforeG && !data.liveMerged);
      if (Date.parse(data.generatedAt) >= beforeG) state.data = data;
      note = r.live ? "Auto-refresh on" : (r.liveNote || "Auto-refresh on");
      freshLabel();
      if (changed && !userIsEditing()) {
        if (state.view === "today" || state.view === "outlook") { $("#view").classList.add("noanim"); route(); }
        else if (state.view === "locks") drawLocks();
      }
    }).catch(function () { note = "Auto-refresh could not reach the data"; freshLabel(); })
      .then(function () { autoBusy = false; });
  }
  var lastAuto = 0;
  setInterval(function () {
    var gap = marketLikelyOpen() ? 55000 : 600000;
    if (Date.now() - lastAuto >= gap) { lastAuto = Date.now(); autoRefresh(); }
  }, 5000);
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden && marketLikelyOpen() && Date.now() - lastAuto > 30000) { lastAuto = Date.now(); autoRefresh(); }
  });
})();
