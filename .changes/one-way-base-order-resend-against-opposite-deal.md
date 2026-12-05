---
bump: patch
section: Fixed
---
- One-way futures: a DCA or combo deal is no longer opened while another bot's opposite-direction deal is still placing its base order, and a resting base order is no longer re-sent once the account holds the other direction; the deal is cancelled with a warning instead
