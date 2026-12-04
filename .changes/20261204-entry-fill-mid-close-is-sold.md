---
bump: patch
section: Fixed
---
- A safety order that fills while a spot deal is closing is now sold with the deal instead of being left in the account
- A late entry fill's remainder sale is booked onto the closed deal when the venue reports it after its first answer, and its cost is booked with the right sign
