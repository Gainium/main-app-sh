---
bump: patch
section: Fixed
---
- A refused moved stop loss no longer falls back to a price stop at the stop-loss percentage when the bot's stop loss closes on a webhook or another non-price condition, and falls back to the fixed stop-loss price when one is set
