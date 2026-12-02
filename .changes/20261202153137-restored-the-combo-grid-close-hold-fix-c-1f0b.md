---
bump: patch
section: Fixed
---
- Restored the combo grid fix that keeps closing levels withheld after the exchange refused them for a smaller position, instead of re-sending them (and having them refused again) after every fill. A mistaken revert had removed it from the source tree; running deployments were not affected.
