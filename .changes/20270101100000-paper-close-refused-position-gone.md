---
bump: patch
section: Fixed
---
- Paper trading: a futures deal whose position no longer exists in the simulator now closes at its first refused closing order, once a position read confirms it, with its profit marked as unknown. It used to stay open and keep retrying
