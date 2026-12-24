# Good to know

- **Public content is cached for a minute** in the visitor's browser, and feeds and the sitemap for five. A change can take that long to show up for someone who just loaded the page. Editors always see the fresh version.
- **Node 22 prints a warning** that SQLite is experimental. It works. Node 24.15 and newer do not show it.
- **Finish setup right after deploying.** Until the owner account exists, anyone who finds the address could create it. Set `SETUP_KEY` if that worries you.
- **Passwords** are hashed with PBKDF2-SHA512, 100,000 rounds. That is the ceiling Cloudflare Workers allows.
- **Share and edit links** carry their pass after the `#` in the address. It is never sent to your web server, but scripts on that page can read it. Use short expiry times.
- **Content from share links and Suggest tokens is cleaned** down to plain formatting, links, images and tables before it is stored. In plain text and titles a "<" that would start a tag gets a space after it, so `<b>` is stored as `< b>`.
- **A share link for one page belongs to that page.** Rename the page and the link still works. Delete it and the link stops.
- **Switching demo mode off** removes the demo login and all tokens in that database. If you ran a demo and a real site on the same database, make new tokens afterwards.
- **Helpers have limits.** One save through a share link or a Suggest token holds about 300,000 characters. Suggest tokens and suggest links can make 60 changes in 10 minutes. The owner has neither limit.
- **Redirect addresses** can be 2,000 characters long at most, and a list takes at most 5 filters.
- **One owner account.** There are no extra users or roles yet. Share links cover the "let a client edit" case.
- **Forms** stop simple bots with a hidden field and a timing check. There is no captcha.

## Tests

```
npm test
```

This runs every part of the API against an empty in-memory database. It needs nothing installed besides Node.

[Back to the README](../README.md)
