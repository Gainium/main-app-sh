---
bump: patch
section: Fixed
---
- A DCA deal with added funds whose balance record is rebuilt at close now books the position and profit its fills support, instead of counting the added funds twice; the on-load balance check no longer flags such deals
