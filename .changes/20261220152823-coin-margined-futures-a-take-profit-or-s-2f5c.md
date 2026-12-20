---
bump: patch
section: Fixed
---
- Coin-margined futures: a take profit or stop loss split over several targets is now cut in whole contracts, so the targets together close exactly the position. Before, each target was rounded to a contract on its own and the parts could add up to more or less than the position.
