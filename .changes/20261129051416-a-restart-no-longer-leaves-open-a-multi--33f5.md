---
bump: patch
section: Fixed
---
- A restart no longer leaves open a multi take-profit DCA deal whose position was already closed by an indicator, manual or timer close; the deal is closed and its profit booked. Filled targets recorded on a deal are now counted correctly on restart.
