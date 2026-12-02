---
bump: patch
section: Fixed
---
- A futures DCA deal whose take profit finds less position on the exchange than the deal holds no longer closes silently: the deal and the bot get a warning naming the size on the books, the size the take profit closed, and the exchange position.
- Opening a deal on a one-way futures account where another bot already holds a deal of the same direction on the same pair now raises a bot warning, because both deals share one position on the exchange.
