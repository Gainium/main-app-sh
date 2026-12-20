---
bump: minor
section: Changed
---
- Combo bots no longer keep grid orders on the exchange past the price where take profit closes the whole deal. Fewer orders have to be cancelled before the close, and they leave room under exchange open-order limits. The orders are placed if take profit moves away, is turned off or is set to trailing. This applies to a percentage take profit with smart grids off, on linear futures and on spot long deals. New deals start this way, and deals already open follow a week later.
