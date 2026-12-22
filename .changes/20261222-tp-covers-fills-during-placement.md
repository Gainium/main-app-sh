---
bump: patch
section: Fixed
---
- DCA bots: a take profit sent just after a DCA order filled now covers that fill, so the deal no longer closes with part of the position left open
- A remainder of exactly the exchange's minimum order quantity is now closed with the deal
