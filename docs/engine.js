/* Lock/Float decision engine and plain-English market insight.
   Pure functions, no DOM: used by the web app, the widget script copy and the tests.
   IMPORTANT HONESTY NOTE: the backtest in data.json shows the trend signal does not beat a coin flip,
   so the trend only nudges the score slightly. The decision is mostly risk management:
   how soon you close, upcoming high-impact events, and how much you can afford to be wrong. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Engine = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var DAY = 86400000;

  function parseDay(s) { var p = s.split("-"); return Date.UTC(+p[0], +p[1] - 1, +p[2]); }
  function daysBetween(a, b) { return Math.round((parseDay(b) - parseDay(a)) / DAY); }
  // Dates and times are in U.S. Eastern time, the clock the markets and releases use.
  function etParts(now) {
    var f = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    var o = {}; f.formatToParts(now || new Date()).forEach(function (p) { o[p.type] = p.value; });
    return o;
  }
  function todayStr(now) { var o = etParts(now); return o.year + "-" + o.month + "-" + o.day; }
  function etClock(now) { var o = etParts(now); return o.hour + ":" + o.minute; }
  function addDays(s, n) {
    var d = new Date(parseDay(s) + n * DAY);
    return d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0") + "-" + String(d.getUTCDate()).padStart(2, "0");
  }
  function bp(x) { return Math.round(x * 100 * 10) / 10; }   // percent points -> basis points, 1 decimal

  function pmt(rate, years, principal) {
    var r = rate / 100 / 12, n = years * 12;
    if (!r) return principal / n;
    return principal * r / (1 - Math.pow(1 + r, -n));
  }
  // Monthly payment change for an eighth of a point (0.125%) on a 30-year loan.
  function eighthImpact(rate, loan) {
    if (!rate || !loan) return null;
    return pmt(rate + 0.125, 30, loan) - pmt(rate, 30, loan);
  }

  // Upcoming events from today through `days` days ahead. An event earlier today that has already
  // happened (Eastern time) is left out.
  function eventsWithin(events, today, days, now) {
    var end = addDays(today, days), isToday = today === todayStr(now), clock = etClock(now);
    return (events || []).filter(function (e) {
      if (e.date < today || e.date > end) return false;
      return !(isToday && e.date === today && e.time <= clock);
    });
  }

  // Change in the 10-year yield (percentage points) over n trading days from the daily history.
  function change(hist, n) {
    var a = hist.tnx; if (a.length <= n) return null;
    return a[a.length - 1] - a[a.length - 1 - n];
  }
  function daysSinceHigher(hist) {
    var a = hist.tnx, last = a[a.length - 1];
    for (var i = a.length - 2; i >= 0; i--) if (a[i] > last) return a.length - 1 - i;
    return a.length; // highest in the whole window
  }
  function percentileOfRange(hist) {
    var a = hist.tnx, last = a[a.length - 1], lo = Math.min.apply(null, a), hi = Math.max.apply(null, a);
    return { lo: lo, hi: hi, pos: hi === lo ? 0.5 : (last - lo) / (hi - lo) };
  }

  var TOLERANCE = { cautious: 15, balanced: 0, flexible: -15 };

  /* input: { daysToClose:number, tolerance:'cautious'|'balanced'|'flexible', rate?:number, loan?:number }
     returns decision object. */
  function advise(data, input, now) {
    var today = todayStr(now);
    var d = Math.max(1, Math.round(input.daysToClose));
    var tol = input.tolerance || "balanced";
    var look = data.outlook;
    var h = d <= 2 ? 1 : d <= 7 ? 3 : 5;
    var p = look.horizons[String(h)].pUp;
    var lean = p >= 0.53 ? "up" : p <= 0.47 ? "down" : "flat";
    var sigmaWeekBp = look.sigmaDailyBp * Math.sqrt(5);
    var window = Math.min(d, 30);
    var evs = eventsWithin(data.events, today, window, now);
    var highEvs = evs.filter(function (e) { return e.impact === "high"; });
    var nearHigh = eventsWithin(data.events, today, 2, now).filter(function (e) { return e.impact === "high"; });

    var score = 0, reasons = [];
    if (d <= 7) { score += 50; reasons.push("Closing in " + d + " day" + (d === 1 ? "" : "s") + ": little time to benefit from a rate dip, but plenty of time for a bad day to cost you."); }
    else if (d <= 15) { score += 30; reasons.push("Closing in " + d + " days: a moderate window, so one bad move is hard to recover from."); }
    else if (d <= 30) { score += 15; reasons.push("Closing in " + d + " days: enough runway to float if you set a safety trigger."); }
    else { score += 5; reasons.push("Closing in " + d + " days: a long runway gives you room to wait."); }

    if (nearHigh.length) {
      score += 25;
      reasons.push("High-impact release within 2 days: " + nearHigh.map(function (e) { return e.name + " (" + e.date + ")"; }).join(", ") + ". Rates can jump in minutes.");
    }
    var extra = Math.min(2, highEvs.length) * 10;
    if (extra) { score += extra; reasons.push(highEvs.length + " high-impact event" + (highEvs.length === 1 ? "" : "s") + " fall before you close, each a chance for a sharp move.") }

    if (lean === "up") { score += 10; reasons.push("The trend reading leans toward higher rates (about " + Math.round(p * 100) + "% chance of a higher 10-year yield over " + h + " trading day" + (h === 1 ? "" : "s") + "). Treat this as a small nudge: its backtest is close to a coin flip."); }
    else if (lean === "down") { score -= 10; reasons.push("The trend reading leans toward lower rates (about " + Math.round((1 - p) * 100) + "% chance of a lower 10-year yield over " + h + " trading day" + (h === 1 ? "" : "s") + "). Treat this as a small nudge: its backtest is close to a coin flip."); }
    else { reasons.push("The trend reading is roughly even, so it adds no push either way."); }

    var t = TOLERANCE[tol] || 0;
    if (t) { score += t; reasons.push(tol === "cautious" ? "You prefer certainty, which tilts the call toward locking." : "You can accept some risk, which tilts the call toward floating."); }

    var decision, tone;
    if (score >= 65) { decision = "LOCK"; tone = "lock"; }
    else if (score >= 45) { decision = "LOCK SOON"; tone = "soon"; }
    else if (score >= 25) { decision = "FLOAT WITH A STOP"; tone = "float"; }
    else { decision = "FLOAT"; tone = "float"; }

    var last = data.quotes.tnx.price;
    var stopBp = Math.max(5, Math.round(sigmaWeekBp * 0.6));
    var action;
    if (decision === "LOCK") action = "Lock today. " + (nearHigh.length ? "Do it before the next release." : "Waiting adds risk without a clear reason to expect a better rate.");
    else if (decision === "LOCK SOON") action = "Plan to lock within the next few days" + (highEvs.length ? ", ideally before " + highEvs[0].name + " on " + highEvs[0].date : "") + ".";
    else action = "You can keep floating, but set a safety trigger: lock if the 10-year yield closes above " + (last + stopBp / 100).toFixed(2) + "% (+" + stopBp + " bp from now)" + (highEvs.length ? ", and lock before " + highEvs[0].name + " on " + highEvs[0].date : "") + ".";

    var eighth = eighthImpact(input.rate || (data.pmms && data.pmms.rate30), input.loan);
    return {
      decision: decision, tone: tone, score: Math.max(0, Math.min(100, Math.round(score))),
      action: action, reasons: reasons, horizonDays: h, pUp: p, lean: lean,
      weeklyRangeBp: Math.round(sigmaWeekBp * 10) / 10, stopBp: stopBp,
      stopLevel: Math.round((last + stopBp / 100) * 1000) / 1000,
      eighthPayment: eighth, upcoming: evs
    };
  }

  /* Plain-English summary, rule based (free, no AI service). Returns array of {title, text}. */
  function insight(data, now) {
    var today = todayStr(now);
    var q = data.quotes, hist = data.history, out = [];
    var y = q.tnx.price;
    var c1 = change(hist, 1), c5 = change(hist, 5), c20 = change(hist, 20);
    var rng = percentileOfRange(hist), since = daysSinceHigher(hist);
    var dirWord = c5 > 0.02 ? "climbed" : c5 < -0.02 ? "slipped" : "held steady";
    var t = "The 10-year Treasury yield, the main guide for mortgage rates, is " + y.toFixed(2) + "%. It has " + dirWord + " " + Math.abs(bp(c5)) + " bp over five trading days and " + (c20 >= 0 ? "risen " : "fallen ") + Math.abs(bp(c20)) + " bp over twenty.";
    if (since >= hist.tnx.length - 1) t += " That is the highest close in the past year.";
    else if (since >= 20) t += " It is the highest close in " + since + " trading days.";
    t += " It sits at " + Math.round(rng.pos * 100) + "% of its one-year range (" + rng.lo.toFixed(2) + "% to " + rng.hi.toFixed(2) + "%).";
    out.push({ title: "Where rates stand", text: t });

    var m5 = (hist.mbb[hist.mbb.length - 1] / hist.mbb[hist.mbb.length - 6] - 1) * 100;
    out.push({ title: "Mortgage bonds", text: "The MBS proxy fund (MBB) is " + (m5 >= 0 ? "up " : "down ") + Math.abs(m5).toFixed(2) + "% over five trading days. Falling mortgage-bond prices push mortgage rates up and rising prices pull them down, so " + (m5 < -0.15 ? "this adds to upward pressure on rates." : m5 > 0.15 ? "this is a mild tailwind for lower rates." : "this is not pointing strongly either way.") + " This is a free, delayed proxy, not live lender pricing." });

    if (data.curve && data.curve.latest) {
      var r = data.curve.latest.rates, s = (r["10Y"] - r["2Y"]);
      out.push({ title: "Yield curve", text: "The gap between the 10-year and 2-year yields is " + bp(s) + " bp (" + r["2Y"].toFixed(2) + "% vs " + r["10Y"].toFixed(2) + "%). " + (s > 0 ? "A positive gap is the normal shape: investors want more for lending longer." : "A negative gap means short-term yields exceed long-term ones, a sign markets expect slower growth or rate cuts.") });
    }

    var next = eventsWithin(data.events, today, 14, now).filter(function (e) { return e.impact === "high"; });
    if (next.length) {
      var e0 = next[0], dd = daysBetween(today, e0.date);
      out.push({ title: "What's next", text: "Next major event: " + e0.name + " " + (dd === 0 ? "today" : dd === 1 ? "tomorrow" : "in " + dd + " days") + " (" + e0.date + ", " + e0.time + " ET)." + (next.length > 1 ? " After that: " + next.slice(1, 3).map(function (e) { return e.name + " on " + e.date; }).join("; ") + "." : "") + " Rates often move more on these days than on a typical day." });
    } else {
      out.push({ title: "What's next", text: "No major scheduled releases in the next two weeks, so rate moves are more likely to come from headlines and general market flow." });
    }

    var o = data.outlook, b = data.backtest["5"], p5 = o.horizons["5"].pUp;
    out.push({ title: "Trend outlook, honestly", text: "Trend reading: " + o.bucketName.toLowerCase() + ". On past days with a similar reading, the 10-year yield was higher five trading days later about " + Math.round(p5 * 100) + "% of the time (" + o.horizons["5"].samples + " comparable days). Tested day by day over about " + b.testDays + " days, calls from this method were right " + Math.round(b.callHitRate * 100) + "% of the time versus " + Math.round(b.alwaysSameDirectionHitRate * 100) + "% for simply always guessing the more common direction. In plain terms, short-term rate direction is very hard to predict, so use this as context, not a forecast." });
    return out;
  }

  return { etClock: etClock, advise: advise, insight: insight, eighthImpact: eighthImpact, pmt: pmt, eventsWithin: eventsWithin,
           daysBetween: daysBetween, todayStr: todayStr, addDays: addDays, change: change, bp: bp,
           percentileOfRange: percentileOfRange, daysSinceHigher: daysSinceHigher };
});
