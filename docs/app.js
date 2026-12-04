/* LockDesk app: renders data.json (written by collector/collect.py) and runs the Engine. */
(function () {
  "use strict";
  var E = window.Engine;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var state = { data: null, view: "today", range: "1M", quickDays: 30,
                adv: { days: 30, tol: "balanced", rate: "", loan: "" } };

  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) { if (k === "text") n.textContent = attrs[k]; else n.setAttribute(k, attrs[k]); });
    (kids || []).forEach(function (c) { n.appendChild(c); });
    return n;
  }
  var MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function shortDate(s) { var p = s.split("-"); return MON[+p[1] - 1] + " " + (+p[2]); }
  function fmt2(x) { return x.toFixed(2); }
  function money(x) { return "$" + Math.round(x).toLocaleString("en-US"); }
  function relDay(n) { return n === 0 ? "Today" : n === 1 ? "Tomorrow" : "In " + n + " days"; }

  /* ---------- saved data: Magica storage if present, else this browser's localStorage ---------- */
  var mem = {};
  var store = {
    get: function (k) {
      var m = window.magica && window.magica.data;
      var p = m ? m.get(k).then(function (v) { return v; }).catch(function () { return undefined; }) : Promise.resolve(undefined);
      return p.then(function (v) {
        if (v !== undefined && v !== null) return v;
        try { var raw = localStorage.getItem(k); if (raw) return JSON.parse(raw); } catch (e) { /* private mode */ }
        return mem[k] === undefined ? null : mem[k];
      });
    },
    set: function (k, v) {
      mem[k] = v;
      try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ }
      var m = window.magica && window.magica.data;
      return m ? m.set(k, v).catch(function () { }) : Promise.resolve();
    }
  };

  /* ---------- line chart (SVG, hover tooltip, direct end label) ---------- */
  function lineChart(host, cfg) {
    host.innerHTML = "";
    var wrap = el("div", { "class": "chartwrap" }); host.appendChild(wrap);
    var W = Math.max(280, wrap.clientWidth || host.clientWidth || 600), H = cfg.height || 230;
    var m = { l: 46, r: 16, t: 12, b: 26 }, iw = W - m.l - m.r, ih = H - m.t - m.b;
    var all = []; cfg.series.forEach(function (s) { s.pts.forEach(function (p) { all.push(p[1]); }); });
    var lo = Math.min.apply(null, all), hi = Math.max.apply(null, all), pad = (hi - lo) * 0.12 || 0.05;
    lo -= pad; hi += pad;
    var n = cfg.series[0].pts.length;
    var X = function (i) { return m.l + (n === 1 ? iw / 2 : i / (n - 1) * iw); };
    var Y = function (v) { return m.t + (1 - (v - lo) / (hi - lo)) * ih; };
    var ns = "http://www.w3.org/2000/svg";
    var svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 " + W + " " + H); svg.setAttribute("role", "img"); svg.setAttribute("aria-label", cfg.label);
    var g = "";
    for (var t = 0; t <= 3; t++) {
      var v = lo + (hi - lo) * t / 3, y = Y(v);
      g += '<line x1="' + m.l + '" x2="' + (W - m.r) + '" y1="' + y + '" y2="' + y + '" stroke="var(--line)" stroke-width="1"/>' +
           '<text x="' + (m.l - 6) + '" y="' + (y + 4) + '" text-anchor="end">' + cfg.yFmt(v) + '</text>';
    }
    (cfg.xTicks || []).forEach(function (tk) {
      g += '<text x="' + X(tk.i) + '" y="' + (H - 6) + '" text-anchor="' + (tk.i === 0 ? "start" : tk.i === n - 1 ? "end" : "middle") + '">' + esc(tk.label) + '</text>';
    });
    cfg.series.forEach(function (s, si) {
      var d = s.pts.map(function (p, i) { return (i ? "L" : "M") + X(i).toFixed(1) + " " + Y(p[1]).toFixed(1); }).join(" ");
      if (cfg.area && si === 0) g += '<path d="' + d + ' L' + X(n - 1) + " " + (m.t + ih) + " L" + X(0) + " " + (m.t + ih) + ' Z" fill="var(--ink)" opacity=".07"/>';
      g += '<path d="' + d + '" fill="none" stroke="' + (s.color || "var(--ink)") + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"' + (s.dash ? ' stroke-dasharray="6 5"' : "") + '/>';
      var last = s.pts[s.pts.length - 1];
      g += '<circle cx="' + X(s.pts.length - 1) + '" cy="' + Y(last[1]) + '" r="4.5" fill="' + (s.color || "var(--ink)") + '" stroke="var(--card)" stroke-width="2"/>';
    });
    g += '<g class="hv" style="display:none"><line class="vl" y1="' + m.t + '" y2="' + (m.t + ih) + '" stroke="var(--muted)" stroke-width="1" stroke-dasharray="3 3"/></g>';
    g += '<rect class="hit" x="' + m.l + '" y="' + m.t + '" width="' + iw + '" height="' + ih + '" fill="transparent" style="touch-action:pan-y"/>';
    svg.innerHTML = g; wrap.appendChild(svg);
    var tip = el("div", { "class": "tip" }); wrap.appendChild(tip);
    var hv = svg.querySelector(".hv"), vl = svg.querySelector(".vl"), dots = [];
    cfg.series.forEach(function (s) {
      var c = document.createElementNS(ns, "circle"); c.setAttribute("r", "5"); c.setAttribute("fill", s.color || "var(--ink)");
      c.setAttribute("stroke", "var(--card)"); c.setAttribute("stroke-width", "2"); hv.appendChild(c); dots.push(c);
    });
    function show(ev) {
      var box = svg.getBoundingClientRect(), scale = W / box.width;
      var px = (ev.clientX - box.left) * scale;
      var i = Math.max(0, Math.min(n - 1, Math.round((px - m.l) / iw * (n - 1))));
      hv.style.display = ""; vl.setAttribute("x1", X(i)); vl.setAttribute("x2", X(i));
      var lines = [cfg.labels[i]];
      cfg.series.forEach(function (s, si) {
        var p = s.pts[Math.min(i, s.pts.length - 1)]; dots[si].setAttribute("cx", X(i)); dots[si].setAttribute("cy", Y(p[1]));
        lines.push((cfg.series.length > 1 ? s.name + ": " : "") + cfg.yFmt(p[1], true));
      });
      tip.textContent = ""; lines.forEach(function (l, k) { if (k) tip.appendChild(document.createElement("br")); tip.appendChild(document.createTextNode(l)); });
      tip.style.left = Math.max(50, Math.min(W - 50, X(i) / scale)) + "px"; tip.style.top = (Y(cfg.series[0].pts[i][1]) / scale) + "px"; tip.classList.add("on");
    }
    function hide() { hv.style.display = "none"; tip.classList.remove("on"); }
    var hit = svg.querySelector(".hit");
    hit.addEventListener("pointermove", show); hit.addEventListener("pointerdown", show); hit.addEventListener("pointerleave", hide);
    return svg;
  }
  function onResize(fn) {
    var t; var h = function () { clearTimeout(t); t = setTimeout(fn, 120); };
    window.addEventListener("resize", h); return function () { window.removeEventListener("resize", h); };
  }
  var cleanup = [];

  function tableFor(headers, rows) {
    var d = el("details", { "class": "table" }, [el("summary", { text: "View as table" })]);
    var t = el("table"), th = el("tr");
    headers.forEach(function (h) { th.appendChild(el("th", { text: h })); }); t.appendChild(el("thead", {}, [th]));
    var tb = el("tbody"); rows.forEach(function (r) { var tr = el("tr"); r.forEach(function (c) { tr.appendChild(el("td", { text: c })); }); tb.appendChild(tr); });
    t.appendChild(tb); d.appendChild(t); return d;
  }

  function dirClass(x, risingIsBad) { if (Math.abs(x) < 1e-9) return "flat"; return (x > 0) === risingIsBad ? "bad" : "good"; }
  function arrow(x) { return x > 0 ? "▲ " : x < 0 ? "▼ " : "▬ "; }

  window.__LD = { state: state, el: el, esc: esc, $: $, lineChart: lineChart, onResize: onResize, cleanup: cleanup, tableFor: tableFor,
    shortDate: shortDate, fmt2: fmt2, money: money, relDay: relDay, store: store, dirClass: dirClass, arrow: arrow, E: E };
})();
