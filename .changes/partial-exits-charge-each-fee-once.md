---
bump: patch
section: Fixed
---

- DCA deals: a partial exit (reduce funds, or one target of a multi take-profit) charges only the fees not charged yet, so profit and commission no longer repeat earlier fees while the deal is open
- DCA deals: cancelling or closing a deal after a partial exit no longer takes the same fees from its profit again, and the stored commission is the sum of the fees paid
