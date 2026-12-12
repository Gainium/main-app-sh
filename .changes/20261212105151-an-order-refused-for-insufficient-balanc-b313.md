---
bump: patch
section: Fixed
---
- An order refused for insufficient balance is sent again within seconds of the account receiving the funds, instead of after its 5–60 minute retry wait, and the bot's error status clears once it is placed
