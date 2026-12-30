---
bump: patch
section: Fixed
---
- Unrealized and Net PnL of a spot grid that was closed and restarted on a new start price now match what the grid holds. Before, the result of an earlier run was taken off Unrealized, so an earlier profit showed as a loss
