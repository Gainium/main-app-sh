---
bump: patch
section: Fixed
---
- A new DCA or Combo futures deal opens at its own bot's leverage: it is set just before the deal opens when nothing is open on the pair
- When another bot has the pair open at a different leverage, a new deal on isolated margin is refused and on cross margin opens with a warning; both name the other bot and its leverage
- Starting or saving a bot no longer changes the leverage of a pair another bot has open
