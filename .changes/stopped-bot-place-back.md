---
bump: patch
section: Fixed
---
- A stopped DCA or Combo bot that still has open deals places their orders again after the exchange cancels them, and after a closed-market, price-range or unconfirmed placement wait
- A combo grid order of a closed minigrid no longer stays listed as open when the exchange reports its cancel late
