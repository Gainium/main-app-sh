---
bump: patch
section: Fixed
---
- A DCA futures deal no longer counts an entry fill twice when its ledger is rebuilt while the fill's booking is still queued, which left the deal larger than its position and the final close refused as "nothing left to close"
