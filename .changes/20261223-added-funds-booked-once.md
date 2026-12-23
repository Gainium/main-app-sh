---
bump: patch
section: Fixed
---
- Restarting a DCA bot no longer books a deal's added funds again. Repeats left by earlier restarts are taken out at the next start, which corrects the deal's level count, position entries and maximum usage
