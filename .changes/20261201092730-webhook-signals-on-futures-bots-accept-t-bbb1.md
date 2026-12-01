---
bump: patch
section: Fixed
---
- Webhook signals on futures bots accept TradingView perpetual tickers (`BTCUSDT.P`) as the symbol. The suffix never resolves to a dated contract
