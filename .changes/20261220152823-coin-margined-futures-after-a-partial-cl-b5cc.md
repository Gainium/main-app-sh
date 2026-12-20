---
bump: patch
section: Fixed
---
- Coin-margined futures: after a partial close, the remaining close orders are sized from the value already closed. Before, the closed part was valued wrongly and the next order could be the wrong size.
