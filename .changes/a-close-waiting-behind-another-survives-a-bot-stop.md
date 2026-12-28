---
bump: patch
section: Fixed
---

- When two deals of a bot close at the same moment and the bot stops or restarts, the second deal's leftover orders are cancelled and its result, close time and alert are recorded
- A bot that closes itself after a number of deals or an amount of profit stays closed when its price is outside the configured range
