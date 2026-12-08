---
bump: patch
section: Fixed
---
- A stop loss moved into profit whose close was refused no longer closes the deal at whatever price the market reached; while the price stays past the moved level, the deal is held to the stop loss from before the move, and the moved stop re-arms once the price comes back
