# Undo, backup and passwords

**Earlier versions.** Each time the title or content of an entry changes, the version before it is kept. Open the entry, then "Earlier versions", and press Restore. The last 10 are kept.

**Backup.** Under **Settings**, "Download backup" saves one file with your content, collections, forms, messages, redirects and uploaded files (up to about 25 MB of files on Node and Docker, 8 MB on the other hosts). Keep it private, because form messages are in it.

**Restore.** "Restore from a backup" replaces everything on the site with what is in the file. The file is checked first, and the swap happens in one step, so a damaged file changes nothing. Your login, tokens and share links stay as they are. This is also how you move from one host to another: download on the old one, restore on the new one. On Netlify and Vercel a backup has to be smaller than about 4 MB to restore, because of their upload limits.

## Forgot your password?

TeenyXS sends no email, so the way back in goes through your hosting settings:

1. Add a setting called `RESET_KEY` with any long value you make up. Restart, or deploy again.
2. On the login screen press "Forgot your password?" and type your email, that key and a new password.
3. Remove `RESET_KEY` again.

[Back to the README](../README.md)
