---
bump: patch
section: Fixed
---
- Bybit, cross margin: a bot on a USDT or USDC perpetual starts when BTC or other collateral covers its margin, instead of being refused for holding no USDT. Isolated margin still needs USDT or USDC. The bot warns once a day that fees and losses can become borrowed USDT.
