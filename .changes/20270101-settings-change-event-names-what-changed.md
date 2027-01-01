---
bump: patch
section: Fixed
---
- A bot's event log lists only the settings that really changed. Order execution settings show the changed fields with their old and new values instead of `[object Object]`, changed lists and newly set or cleared settings are named, and a save that changes nothing adds no entry
- Saving a Signal Bot adds one "Signal Bot settings were changed" entry instead of two "DCA bot" entries, and lists changes to its signal settings
