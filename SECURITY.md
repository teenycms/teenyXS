# Security

## Reporting a problem

Please do not open a public issue for a security problem.

Report it privately on GitHub: open the **Security** tab of this repository and choose **Report a vulnerability**. Say what you found, how to reproduce it, and which version and host you used.

You should get a first reply within a week. Once a fix is out, you will be credited in the changelog unless you prefer not to be.

## Which versions get fixes

Only the latest release.

## How TeenyXS protects a site

- Passwords are hashed with PBKDF2-SHA512, 100,000 rounds. Login is limited to 8 tries per 15 minutes for each address.
- The session cookie is HttpOnly and SameSite=Lax. Every change from the dashboard also needs a CSRF token.
- API tokens, share links and sessions are stored as hashes, never as plain text.
- HTML that comes in through a share link or a Suggest token is cleaned down to plain formatting, links, images and tables. Plain text and titles from the same sources cannot hold a tag.
- A share link for one page is tied to that page, and stops working when the page is deleted.
- On Node and Docker, only the owner can send a large restore, and only the owner or a write token a large upload. Everything else is held to 2 MB.
- Uploads are limited to images, PDF, MP3 and MP4, and are served with headers that stop them from running scripts.
- The dashboard sets a Content-Security-Policy, so only its own scripts can run there.
- The MCP endpoint is off by default.

## Things an owner should do

- Create the owner account right after deploying, or set `SETUP_KEY` first.
- Remove `RESET_KEY` from the hosting settings after resetting a password.
- Keep backup files private. They hold all content, form messages and the webhook signing secret.
- Give AI tools a Suggest token, not a Write token.
- Use short expiry times for share links.
