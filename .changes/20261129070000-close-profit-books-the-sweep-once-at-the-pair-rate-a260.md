---
bump: patch
section: Fixed
---
- A DCA close that sweeps the rest of a partly filled take-profit books the sweep's result and fee once, so a losing close no longer shows a profit.
- A close's USD profit is valued at the rate of the deal's pair even when the venue reports the take-profit under its own symbol spelling, instead of at a rate of 1.
