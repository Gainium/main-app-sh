---
bump: patch
section: Fixed
---
- Combo bot: when a bot starts, each grid's exit orders are sized from the grid's own filled orders, so a grid no longer lists exits for base it has already sold, and gets back exits that an earlier trim had removed
- Combo bot: an exit order resting at a cut size is replaced at its full size when the bot starts
