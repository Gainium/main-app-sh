---
bump: patch
section: Fixed
---
- A multi-target take-profit on a futures venue with a close-order value minimum (e.g. Hyperliquid) folds a target worth under the minimum into its neighbour instead of sending an order the venue refuses, and an order the bot wrote off after a refusal is no longer re-sent as if cancelled from outside
