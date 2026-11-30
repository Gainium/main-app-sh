---
bump: patch
section: Fixed
---
- A limit or chasing close whose order is part filled is now re-priced and sent to market on its timeout like an unfilled one
- A limit or chasing close whose order is cancelled or expired on the exchange is placed again for the rest of the position, and ended with a message when the exchange keeps removing it
- A close signal below its minimum profit no longer stops a close that is already running
- A chasing or split add funds (and a split base order) ends with a message when the exchange refuses a slice, instead of blocking later additions to the deal
- A refused slice of a split close hands the rest of the position to the ordinary close
- A slice whose cancel the exchange did not confirm is not sent a second time
- An add funds order cancelled on the exchange is no longer sent again after a reload
- After a restart a running close keeps the order that is still on the book, a slice filled meanwhile is not bought again, and a close or add funds that stopped long ago is ended instead of acted on
- Combo deals keep the state of a limit close across a restart
