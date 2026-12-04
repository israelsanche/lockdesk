"""Trend outlook model for the 10-year Treasury yield (a proxy for mortgage-rate direction).

Design rules (fixed in advance, nothing is fitted to the backtest):
  * Score = equal-weight average of four volatility-scaled trend signals.
  * The score is placed in one of five fixed buckets.
  * The probability shown for each bucket is the historical frequency of
    'yield higher after h trading days' in that bucket (Laplace smoothed), using
    only samples whose outcome was already known on the day of the forecast.
  * The backtest replays exactly that procedure day by day, so it is out-of-sample.
Pure standard library so it also runs on a free GitHub Actions runner.
"""
import math

HORIZONS = (1, 3, 5)
WARMUP = 60          # days of history needed for the volatility estimate
BURN_IN = 500        # samples before the backtest starts scoring (about 2 years)
CALL_BAND = 0.03     # abstain unless probability is at least this far from 50%
BUCKET_EDGES = (-1.0, -0.35, 0.35, 1.0)
BUCKET_NAMES = ("Strong downward pressure", "Mild downward pressure", "Neutral",
                "Mild upward pressure", "Strong upward pressure")


def _mean(a):
    return sum(a) / len(a)


def _stdev(a):
    m = _mean(a)
    return math.sqrt(sum((x - m) ** 2 for x in a) / (len(a) - 1))


def bucket_of(score):
    for i, e in enumerate(BUCKET_EDGES):
        if score < e:
            return i
    return len(BUCKET_EDGES)


def features(y, m, t):
    """Signals at index t using only data up to and including t. Returns None if not enough data."""
    if t < WARMUP:
        return None
    dy = [y[i] - y[i - 1] for i in range(t - WARMUP + 1, t + 1)]
    rm = [m[i] / m[i - 1] - 1 for i in range(t - WARMUP + 1, t + 1)]
    sig, sigm = _stdev(dy), _stdev(rm)
    if sig <= 0 or sigm <= 0:
        return None
    z1 = (y[t] - y[t - 5]) / (sig * math.sqrt(5))
    z2 = (y[t] - _mean(y[t - 19:t + 1])) / (sig * math.sqrt(10))
    z3 = (y[t] - y[t - 20]) / (sig * math.sqrt(20))
    z4 = -(m[t] / m[t - 5] - 1) / (sigm * math.sqrt(5))   # falling MBS price = rising rates
    score = (z1 + z2 + z3 + z4) / 4.0
    return {"score": score, "z": [z1, z2, z3, z4], "sigma_daily": sig}


def _samples(y, m, h):
    out = []
    for t in range(WARMUP, len(y) - h):
        f = features(y, m, t)
        if f is None or y[t + h] == y[t]:
            continue
        out.append((t, f["score"], 1 if y[t + h] > y[t] else 0))
    return out


def _prob(samples, upto_t, h, bucket):
    """P(up) in a bucket from samples whose outcome was known at index upto_t."""
    ups = cnt = 0
    for t, s, u in samples:
        if t + h <= upto_t and bucket_of(s) == bucket:
            cnt += 1
            ups += u
    return (ups + 1) / (cnt + 2), cnt


def compute(dates, y, m):
    n = len(y)
    now = features(y, m, n - 1)
    result = {"asOfDate": dates[-1], "score": round(now["score"], 3),
              "signals": {k: round(v, 2) for k, v in zip(("momentum5d", "vsMA20", "momentum20d", "mbsConfirm"), now["z"])},
              "bucket": bucket_of(now["score"]), "bucketName": BUCKET_NAMES[bucket_of(now["score"])],
              "sigmaDailyBp": round(now["sigma_daily"] * 100, 2), "horizons": {}}
    backtest = {}
    for h in HORIZONS:
        samples = _samples(y, m, h)
        p, cnt = _prob(samples, n - 1, h, result["bucket"])
        result["horizons"][str(h)] = {
            "pUp": round(p, 3), "samples": cnt,
            "rangeBp": round(now["sigma_daily"] * 100 * math.sqrt(h), 1)}
        # ---- walk-forward backtest
        test = [s for s in samples][BURN_IN:]
        calls = hits = 0
        naive_hits = 0
        brier = brier_base = 0.0
        ups_total = 0
        base_hits = 0
        for t, s, u in test:
            pb, _ = _prob(samples, t, h, bucket_of(s))
            known = [x for x in samples if x[0] + h <= t]
            clim = (sum(x[2] for x in known) + 1) / (len(known) + 2)
            brier += (pb - u) ** 2
            brier_base += (clim - u) ** 2
            ups_total += u
            if (s > 0) == bool(u):
                naive_hits += 1
            if (clim >= 0.5) == bool(u):
                base_hits += 1
            if abs(pb - 0.5) >= CALL_BAND:
                calls += 1
                if (pb > 0.5) == bool(u):
                    hits += 1
        k = len(test)
        backtest[str(h)] = {
            "testDays": k,
            "upFrequency": round(ups_total / k, 3) if k else None,
            "callCoverage": round(calls / k, 3) if k else None,
            "callHitRate": round(hits / calls, 3) if calls else None,
            "alwaysSameDirectionHitRate": round(base_hits / k, 3) if k else None,
            "rawTrendSignHitRate": round(naive_hits / k, 3) if k else None,
            "brierModel": round(brier / k, 4) if k else None,
            "brierBaseline": round(brier_base / k, 4) if k else None,
        }
    return result, backtest
