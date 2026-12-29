---
bump: patch
section: Fixed
---
- Hyperliquid perps: bots check, size and explain an order with the free balance of the wallet that pair trades from (the main wallet, or the builder market wallet such as xyz), not the sum of all wallets. When the money is in another wallet, the message says which one. Accounts where Hyperliquid pools the money are unchanged.
