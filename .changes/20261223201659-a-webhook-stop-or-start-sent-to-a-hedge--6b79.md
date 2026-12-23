---
bump: patch
section: Fixed
---
- A webhook stop or start sent to a hedge bot's own address now stops or starts both its long and short side, with the close option from the alert; hedge DCA bots no longer answer that they are restarting. Actions a hedge can't run itself are refused with a message to use the long or short side's own webhook address.
