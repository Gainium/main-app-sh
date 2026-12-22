---
bump: patch
section: Fixed
---
- A reduce-funds take profit that filled while the bot was stopped or reconnecting is booked as a reduce again, instead of closing the DCA deal with the rest of the position still held; every such reduce is booked, not only the first
