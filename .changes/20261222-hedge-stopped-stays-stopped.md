---
bump: patch
section: Fixed
---
- A stopped hedge bot could come back as running after a service restart, with its hedge-wide take profit and stop loss active again
- A hedge bot shown as running while none of its legs runs is set to stopped at the next service restart
