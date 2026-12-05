---
bump: patch
section: Fixed
---
- A spot short deal whose closing buy-back of the remaining coins is cancelled by the exchange now re-sends it once; when the account lacks the quote to pay for it, or the re-send is also cancelled, the deal records the coins not bought back and the user is warned instead of the deal closing silently. A buy-back filled at close is now booked with the right profit sign
