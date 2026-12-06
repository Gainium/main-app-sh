---
bump: patch
section: Fixed
---
- DCA chasing-limit close no longer places a second take profit when the first one fills while being cancelled and its remainder is still being bought or sold at market
- A closing order of a DCA deal is now bounded by what the deal's entries opened minus what its closes already moved, and refused when nothing is left
