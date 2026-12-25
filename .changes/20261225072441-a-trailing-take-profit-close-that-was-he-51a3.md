---
bump: patch
section: Fixed
---
- A trailing take profit close that was held back after repeated balance refusals no longer uses up its retries or pauses the deal's trailing: the deal keeps trying at its take profit, also after a restart
