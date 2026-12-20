---
bump: patch
section: Fixed
---
- Live indicators rebuilt after a restart now replay enough history for EMA-type moving averages to match a continuous calculation, and count the moving-average-ratio trend-filter lookback, so live entry signals match the backtest right after a restart
