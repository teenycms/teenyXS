# TeenyXS

A tiny headless CMS with zero dependencies. Add one script tag to the site you already have, click the parts you want to manage, and edit them right on the page.

Version 0.2.0. Apache 2.0.

![Editing a heading right on the page, with the TeenyXS bar at the bottom](docs/edit-on-your-site.jpg)

## What it does

- **Edit on your own site.** Log in, open your site, click a heading or a paragraph, type, save.
- **Point and adopt.** Click any text or image on an existing page to bring it under the CMS. No HTML rewrite needed.
- **Suggest and approve.** Share links and AI tools can propose changes. Nothing goes live until you approve it.
- **One-page share links.** Let a client edit a single page or collection. No account, no password, and the link expires.
- **The usual CMS parts.** Pages, posts, custom collections, forms with a message inbox, media uploads, redirects.
- **One line per part.** A list of posts, a page for one post, a search box or a form each take a single line of HTML.
- **Undo and backup.** The last 10 versions of every entry can be restored. The whole site downloads as one file.
- **Two-factor login.** Optional. A code from an authenticator app on top of your password.
- **SEO basics.** Sitemap, robots.txt, per-entry title and description, JSON-LD, RSS and JSON Feed.
- **A clean JSON API** and an **MCP endpoint** for AI tools, off until you switch it on.
- **No npm packages.** Plain JavaScript on the server and in the dashboard. No build step.

## Try it in one minute

There is a [live demo](https://teenyxs-demo.vercel.app/admin/) if you just want a look. The login is filled in for you, and it resets every hour.

To run it yourself you need [Node.js](https://nodejs.org) 22.13 or newer. Node 24 is the smoother choice (see [Good to know](docs/good-to-know.md)).

```
node server.js --demo
```

Open http://localhost:8787/admin/. The demo login is filled in for you. Press **Edit on your site** in the sidebar to try editing on the built-in test page.

Demo mode loads a sample bakery site and resets it every hour. On Node it uses its own database file, so it never touches your real content. On the other hosts, only switch `DEMO` on for an empty database. It refuses to run on one that holds a real site.

## Run it for real

```
node server.js
```

Open http://localhost:8787/admin/ and create the owner account. Your content is saved in the `data/` folder next to `server.js`. Back up that folder and you have backed up everything.

It also runs on Vercel, Docker, Cloudflare Workers and Netlify. The steps for each are in [Hosting](docs/hosting.md).

## Guides

The [wiki](https://github.com/teenycms/TeenyXS/wiki) is the full manual: installing, using the dashboard, settings and fixing common problems. The pages below are the short versions.

| Guide | What is in it |
| --- | --- |
| [Hosting](docs/hosting.md) | Settings, Vercel, Docker, Cloudflare Workers and Netlify, and what is tested so far. |
| [Connect the site you already have](docs/connect-your-site.md) | The script tag, adopting parts of a page, lists, forms, share links and suggestions. |
| [Undo, backup and passwords](docs/backup-and-passwords.md) | Earlier versions, backup and restore, moving to another host, a forgotten password. |
| [The API](docs/api.md) | Endpoints, tokens and the webhook. |
| [SEO and AI tools](docs/seo-and-ai.md) | Sitemap, feeds, redirects, `llms.txt` and the MCP endpoint. |
| [Good to know](docs/good-to-know.md) | Caching, security notes, limits and how to run the tests. |

## License

Apache License 2.0. See [LICENSE](LICENSE). Copyright 2026 Webzing.

Changes are listed in [CHANGELOG.md](CHANGELOG.md). To report a security problem, see [SECURITY.md](SECURITY.md).
