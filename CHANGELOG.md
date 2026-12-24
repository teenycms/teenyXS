# Changelog

## 0.2.0

- Two-factor login: an optional code from an authenticator app, set up under Settings.
- One page can show any post: `data-teeny-entry="posts"` picks the entry from the address.
- A search box for your site: `data-teeny-search="posts"`.
- `data-more="More"` on a list adds a button that loads the next lot.
- The dashboard shows the exact code to paste for a list, a single entry, a search box and a form.
- The dashboard says so when "Address of your real site" is still empty.
- Vercel and Netlify are now tested on the real hosts.
- Demo mode is safe to put on a public address: formatted text is always cleaned, and visitors cannot change the address of the real site or add redirects that lead to other sites.
- Pick a picture's width (Small, Medium, Full width) while editing, in the dashboard and on the page.
- Pictures no longer spill out of the part they sit in on sites without their own picture rule.
- A tagged part with no entry yet can be created by clicking it while editing.
- Adopt no longer offers parts that are already managed.
- Backups now carry the earlier versions of each entry.
- Opening a page or post address on the CMS itself shows a short explanation, not a raw error.
- Searching for % or _ finds those characters, not everything.
- Redirects from addresses TeenyXS uses itself, such as /admin, are refused.
- A file that is too large for the host gets a readable message.
- On Vercel, /admin without the slash can no longer be framed, and the _headers file is no longer served.
- A share link for one page now belongs to that page. It follows a rename, and stops working when the page is deleted.
- Helpers (share links and Suggest tokens) can no longer store a tag in plain text or a title. A "<" that would start a tag gets a space after it.
- Helpers keep the class names already on a page when they edit it, and cannot add their own.
- One save from a helper holds about 300,000 characters, and Suggest tokens and suggest links are limited to 60 changes in 10 minutes.
- Demo mode has limits: 200 entries, 20 collections, forms and files, 50,000 characters per entry, and 8 logins per address in 15 minutes.
- Switching demo mode off removes the demo login and every token made while it was on.
- Two-factor codes cannot be used twice.
- Restore keeps uploaded files the backup names but does not carry, and removes share links whose page did not come back.
- Redirects: 2,000 characters at most, and none that lead to another site by a trick address.
- Lists take at most 5 filters in one request.
- On Node and Docker, only the owner can send a large restore and only the owner or a write token a large upload. Everything else is held to 2 MB.
- On Node and Docker, a warning is printed when requests come through a proxy and TRUST_PROXY is not set.
- Tables are allowed in formatted text from helpers.
- Existing sites upgrade themselves on first start. Nothing needs doing.

## 0.1.0

First release.

- Edit on your own site: click a part of the page, type, save. Works with the keyboard too.
- Point and adopt: click any text or image on an existing page to manage it from then on.
- Suggest and approve: share links and AI tools propose changes, the owner approves them.
- Share links limited to one page or one collection, with an expiry date.
- Pages, posts, custom collections, forms with an inbox, media uploads and redirects.
- Earlier versions: the last 10 versions of every entry are kept and can be restored.
- Backup and restore as one file, which also moves a site from one host to another.
- Password reset with a key from the hosting settings.
- Sitemap, robots.txt, RSS, JSON Feed, llms.txt, per-entry metadata and JSON-LD.
- JSON API, and an MCP endpoint that is off until the owner switches it on.
- Demo mode with sample content that resets every hour.
- Runs on Node.js, Docker, Cloudflare Workers, Netlify and Vercel.
