---
bump: patch
section: Fixed
---
- Profit and portfolio charts no longer fail when the account time zone is in the wrong case, an older alias name, or not a zone at all; they use an equivalent zone the database can read, or UTC
