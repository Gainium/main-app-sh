---
bump: patch
section: Fixed
---
- A refused stop-loss close of a stop moved into profit is retried until it closes, instead of waiting for the price to cross the level again
