---
bump: patch
section: Fixed
---
- The order timeline's CSV export names a closing order for what it was: "Stop loss", "Take profit", "Reduce" for a partial reduction, or "Closing order" when the order does not say. All of them read "Take profit" before. The timeline query and the JSON export return the two fields behind this, `sl` and `reduceFunds`.
