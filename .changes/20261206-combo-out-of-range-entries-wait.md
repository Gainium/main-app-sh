---
bump: patch
section: Fixed
---
- Combo minigrids the price has moved more than one grid step past no longer send entry orders that would fill far from their level on venues that fill through-the-book limits on arrival; the entries are sent again when the price comes back within a step of the range
