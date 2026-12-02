---
bump: patch
section: Fixed
---
- A DCA spot SHORT entry is now sized so its take-profit, priced the way the close prices it, clears the exchange minimum (it used to be raised by one base step, which on a low-priced coin did not reach it)
- A DCA spot SHORT close refused as below the exchange minimum no longer forgets the base it sold: the amount is carried into the bot's next close on the same pair, bought back as far as that deal's own sale proceeds pay for, and named in the bot log
