#!/usr/bin/env python3
"""Collects free market data and writes docs/data.json for the app and the widget.

Sources (all free, no keys): Yahoo Finance chart endpoint (10-year yield ^TNX, MBS ETFs MBB and VMBS,
about 15 minutes delayed), U.S. Treasury daily yield curve, Freddie Mac weekly survey via FRED
(optional; skipped if unreachable). Writes the file only if the essential data arrived.
"""
import json
import os
import sys
import time
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import outlook  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "docs", "data.json")
UA = {"User-Agent": "Mozilla/5.0 (compatible; lock-float-app/1.0)"}
YAHOO = "https://query1.finance.yahoo.com/v8/finance/chart/{sym}?range={rng}&interval={iv}"


def get(url, tries=3, timeout=25):
    last = None
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(1.5 * (i + 1))
    raise RuntimeError(f"GET failed {url}: {last}")


def yahoo(sym, rng, iv):
    d = json.loads(get(YAHOO.format(sym=sym.replace("^", "%5E"), rng=rng, iv=iv)))["chart"]["result"][0]
    off = d["meta"].get("gmtoffset", 0)
    ts = d["timestamp"]
    cl = d["indicators"]["quote"][0]["close"]
    rows = [(t, c) for t, c in zip(ts, cl) if c is not None]
    return d["meta"], off, rows


def daily_series(sym, scale=1.0):
    meta, off, rows = yahoo(sym, "5y", "1d")
    byday = {}
    for t, c in rows:                      # last value of a calendar day wins (drops duplicate bars)
        day = datetime.fromtimestamp(t + off, tz=timezone.utc).strftime("%Y-%m-%d")
        byday[day] = c * scale
    return meta, byday


def intraday(sym, scale=1.0):
    meta, off, rows = yahoo(sym, "5d", "15m")
    return [[t, round(c * scale, 4)] for t, c in rows]


def treasury_curve():
    now = datetime.now(timezone.utc)
    months = [now.strftime("%Y%m"), (now.replace(day=1) - timedelta(days=1)).strftime("%Y%m")]
    cols = [("1M", "BC_1MONTH"), ("3M", "BC_3MONTH"), ("6M", "BC_6MONTH"), ("1Y", "BC_1YEAR"), ("2Y", "BC_2YEAR"),
            ("3Y", "BC_3YEAR"), ("5Y", "BC_5YEAR"), ("7Y", "BC_7YEAR"), ("10Y", "BC_10YEAR"),
            ("20Y", "BC_20YEAR"), ("30Y", "BC_30YEAR")]
    rows = []
    for mth in months:
        url = ("https://home.treasury.gov/resource-center/data-chart-center/interest-rates/pages/xml"
               f"?data=daily_treasury_yield_curve&field_tdr_date_value_month={mth}")
        root = ET.fromstring(get(url))
        for ent in root.iter("{http://www.w3.org/2005/Atom}entry"):
            props = ent.find(".//{http://schemas.microsoft.com/ado/2007/08/dataservices/metadata}properties")
            rec = {}
            for el in props:
                rec[el.tag.split("}")[1]] = el.text
            if rec.get("NEW_DATE"):
                rows.append(rec)
    rows.sort(key=lambda r: r["NEW_DATE"])
    if not rows:
        return None

    def pack(r):
        return {"date": r["NEW_DATE"][:10], "rates": {k: float(r[c]) for k, c in cols if r.get(c)}}
    return {"latest": pack(rows[-1]), "previous": pack(rows[-2]) if len(rows) > 1 else None}


def pmms():
    try:
        csv = get("https://fred.stlouisfed.org/graph/fredgraph.csv?id=MORTGAGE30US&cosd=" +
                  (datetime.now(timezone.utc) - timedelta(days=60)).strftime("%Y-%m-%d"), tries=1, timeout=15).decode()
        rows = [l.split(",") for l in csv.strip().splitlines()[1:] if l.split(",")[1] not in ("", ".")]
        return {"date": rows[-1][0], "rate30": float(rows[-1][1]),
                "prevRate30": float(rows[-2][1]) if len(rows) > 1 else None,
                "source": "Freddie Mac Primary Mortgage Market Survey (weekly)"}
    except Exception as e:  # noqa: BLE001
        print("PMMS skipped:", e)
        return None


def quote(meta_series_days, label):
    days = sorted(meta_series_days)
    last, prev = meta_series_days[days[-1]], meta_series_days[days[-2]]
    return {"label": label, "price": round(last, 4), "prevClose": round(prev, 4),
            "change": round(last - prev, 4), "changePct": round((last / prev - 1) * 100, 3)}


def main():
    tnx_meta, tnx = daily_series("^TNX")
    scale = 0.1 if max(tnx.values()) > 20 else 1.0           # older feed quoted yield x 10
    tnx = {d: v * scale for d, v in tnx.items()}
    mbb_meta, mbb = daily_series("MBB")
    _, vmbs = daily_series("VMBS")
    tnx_id = intraday("^TNX", scale)
    mbb_id = intraday("MBB")
    days = sorted(set(tnx) & set(mbb) & set(vmbs))
    if len(days) < 700:
        raise RuntimeError(f"not enough aligned history: {len(days)} days")
    y = [tnx[d] for d in days]
    m = [mbb[d] for d in days]
    out_look, out_bt = outlook.compute(days, y, m)

    ev = json.load(open(os.path.join(HERE, "events.json")))
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    horizon = (datetime.now(timezone.utc) + timedelta(days=45)).strftime("%Y-%m-%d")
    upcoming = [e for e in ev["events"] if today <= e["date"] <= horizon]

    keep = 260
    data = {
        "generatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "lastMarketDay": days[-1],
        "quoteTime": datetime.fromtimestamp(max(tnx_meta.get("regularMarketTime", 0), mbb_meta.get("regularMarketTime", 0)), tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "delayNote": "Quotes come from free feeds and are typically about 15 minutes delayed. They are not live MBS coupon prices.",
        "quotes": {"tnx": quote({d: tnx[d] for d in days}, "10-Year Treasury yield (%)"),
                   "mbb": quote({d: mbb[d] for d in days}, "MBS ETF (MBB)"),
                   "vmbs": quote({d: vmbs[d] for d in days}, "MBS ETF (VMBS)")},
        "history": {"dates": days[-keep:], "tnx": [round(v, 4) for v in y[-keep:]],
                    "mbb": [round(v, 4) for v in m[-keep:]], "vmbs": [round(vmbs[d], 4) for d in days[-keep:]]},
        "intraday": {"tnx": tnx_id, "mbb": mbb_id},
        "curve": None,
        "pmms": pmms(),
        "events": upcoming,
        "eventsNote": ev["note"],
        "outlook": out_look,
        "backtest": out_bt,
        "outlookMethod": "Equal-weight trend score (5-day and 20-day yield momentum, distance from 20-day average, MBS ETF confirmation) mapped to historical frequency of the yield being higher afterwards. Backtested day by day without look-ahead.",
    }
    try:
        data["curve"] = treasury_curve()
    except Exception as e:  # noqa: BLE001
        print("Treasury curve skipped:", e)

    tmp = OUT + ".tmp"
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(tmp, "w") as f:
        json.dump(data, f, separators=(",", ":"))
    os.replace(tmp, OUT)            # replace only after a complete, successful run
    print("wrote", OUT, os.path.getsize(OUT), "bytes; last day", days[-1], "10y", round(y[-1], 3))


if __name__ == "__main__":
    main()
