---
bump: patch
section: Fixed
---
- A DCA or Combo deal that is cancelled when its own closing order has already filled, or fills during the cancel, is now recorded as closed with its real profit or loss. Before, it could be saved as canceled with no profit, and its event could say a position was left open on the exchange when nothing was left. A closing order that filled only in part is booked as a partial take profit, and the event names what is really left.
