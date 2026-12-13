---
bump: patch
section: Fixed
---
- A balance change no longer asks the venue for futures margin on bots with nothing waiting for funds, which flooded the exchange request budget at every funding settlement
