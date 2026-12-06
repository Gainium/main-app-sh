---
bump: patch
section: Fixed
---
- A DCA or Combo safety order the exchange cancelled with nothing filled is re-placed under a fresh client order id, so a venue that accepts the old id again no longer leaves the filled order stored as cancelled
- An order row stored as cancelled with nothing filled now takes the report of a newer exchange order sent under the same client order id
