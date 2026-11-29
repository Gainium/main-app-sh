---
bump: patch
section: Fixed
---
- A spot hedge bot's short side could still sell the coins its long side holds: sells placed one after another could each be checked against a balance read before the previous sell, and a sell placed several minutes after the last one was checked only against the stored balance. The check now always reads the balance from the exchange.
