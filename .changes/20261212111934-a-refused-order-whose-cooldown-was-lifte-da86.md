---
bump: patch
section: Fixed
---
- A refused order whose cooldown was lifted by a balance report is lifted again only after the exchange refuses it again, so an unchanged balance reported every minute no longer lifts it each time
