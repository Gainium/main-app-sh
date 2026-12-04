---
bump: patch
section: Fixed
---
- A DCA deal's leftover-coin sale is now tracked from the moment it is sent: the next deal on the same pair waits for it before placing its base order, an exchange cancel of that sale is re-sent once even when it arrives late, and if the re-sent sale is cancelled too, the user gets a warning instead of the coins being silently left unmanaged
