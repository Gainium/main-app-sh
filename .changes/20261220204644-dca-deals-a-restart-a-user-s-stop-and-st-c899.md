---
bump: patch
section: Fixed
---
- DCA deals: a restart, a user's stop and start, added or reduced funds and settings edits no longer leave a deal's orders out of step with what it holds: a DCA order is not bought twice after a start, an added-funds fill a stopped process had not booked is booked at start, a take-profit target that already filled is never placed again, a deal closed by a filled target while the bot was stopped stays open until every target is booked, a close sells a DCA order's part bought next to a part sold take profit, and a short spot close is sized from the quote its sales brought.
