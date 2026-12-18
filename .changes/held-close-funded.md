---
bump: patch
section: Fixed
---
- A spot close the exchange kept refusing for insufficient balance is sent on its next retry once the account can pay for it, instead of waiting up to 6 hours for the next scheduled attempt. The notices now say so.
