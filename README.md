# LockDesk

Free mortgage lock/float helper: market dashboard, trend outlook with an honest backtest, Lock/Float advisor, lock tracker and an iPhone/Mac widget.

- `docs/` is the website (served by GitHub Pages). It reads `docs/data.json`.
- `collector/collect.py` downloads free market data and writes `docs/data.json`. A scheduled GitHub Action (`.github/workflows/refresh.yml`) runs it every 15 minutes during market hours and hourly otherwise.
- `widget/` builds the Scriptable widget (`python3 widget/build_widget.py <your data.json URL> widget/LockDesk.js`).
- `collector/events.json` holds the Fed, jobs, CPI and PPI release dates (copied from the Federal Reserve and BLS calendars, covering through Dec 2027). Update it each year.

Data: Yahoo Finance chart feed (10-year yield, MBB, VMBS, delayed about 15 minutes), U.S. Treasury yield curve, Freddie Mac survey via FRED. These are not live lender or MBS coupon prices.

Not financial advice. Short-term rate direction cannot be predicted reliably; the app shows its own backtest so you can see that.
