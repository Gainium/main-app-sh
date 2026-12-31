---
bump: minor
section: Added
---
- Bot statistics can be read for any period: `getBotWindowStats` accepts `from` / `to` and returns a `range` window built from the deals closed in it, and a bot's `tradingCosts` accepts the same two bounds.
- Per-pair statistics for a period with an end measure capital by what was committed during that period, and leave out the drawdown of deals still open after it.
