---
bump: patch
section: Fixed
---
- A repositioned limit base order is no longer placed again while the exchange still lists the cancelled one as live; the bot keeps tracking it and books its fill, or re-places once the exchange ends it unfilled
