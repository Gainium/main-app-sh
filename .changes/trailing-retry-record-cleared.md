---
bump: patch
section: Fixed
---
- A cleared or re-armed trailing take-profit retry record is now removed from the deal in the database, and dropped when the deal closes or is cancelled, so it no longer reloads after a restart
