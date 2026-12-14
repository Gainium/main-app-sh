---
bump: patch
section: Fixed
---
- Hyperliquid: an order refused because the wallet no longer approves the builder fee is now treated as an account-wide refusal (cooldown instead of a re-send every cycle) with its own error type, and the connection carries its builder-fee approval state.
