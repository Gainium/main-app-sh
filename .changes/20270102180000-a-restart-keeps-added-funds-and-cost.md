---
bump: patch
section: Fixed
---
- A bot restart no longer drops funds added to a deal shortly before it: a deal whose saved copy is older than the added funds is loaded from the database
- An open spot deal whose stored cost no longer matches its balances gets the right cost at a restart, so its value and % result are right again
