# Undo, backup and passwords

**Earlier versions.** Each time the title or content of an entry changes, the version before it is kept. Open the entry, then "Earlier versions", and press Restore. The last 10 are kept.

**Backup.** Under **Settings**, "Download backup" saves one file with your content, its earlier versions, collections, forms, messages, redirects and uploaded files (up to about 25 MB of files on Node and Docker, 8 MB on the other hosts). Keep it private, because form messages are in it.

**Restore.** "Restore from a backup" replaces everything on the site with what is in the file. The file is checked first, and the swap happens in one step, so a damaged file changes nothing. Your login and tokens stay as they are. Share links stay only for pages that are in the backup. This is also how you move from one host to another: download on the old one, restore on the new one. On Netlify and Vercel a backup has to be smaller than about 2.5 MB to restore, because of their upload limits.

## Forgot your password?

TeenyXS sends no email, so the way back in goes through your hosting settings:

1. Add a setting called `RESET_KEY` with any long value you make up. Restart, or deploy again.
2. On the login screen press "Forgot your password?" and type your email, that key and a new password.
3. Remove `RESET_KEY` again.

## Two-factor login

Under **Settings**, "Two-factor login" adds a second step to logging in: a 6-digit code from an authenticator app on your phone, such as Google Authenticator, Authy or 1Password. Type your password, press "Set up", add the key to the app, and confirm with one code. A stolen password alone then no longer gets anyone in.

If you lose the phone, use "Forgot your password?" with `RESET_KEY`. That sets a new password and switches two-factor login off, so you can set it up again.

[Back to the README](../README.md)
