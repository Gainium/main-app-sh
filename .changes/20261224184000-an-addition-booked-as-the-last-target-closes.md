---
bump: patch
section: Fixed
---
- **Added funds and several take-profit targets:** when all targets of a futures deal filled in one price move while an add-funds limit order was only part filled, the deal could close and leave the added part open on the exchange with no order. The added part is now closed with the deal, as it already was with a single take profit.
