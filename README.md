# TeenyXS

A tiny headless CMS with zero dependencies. Add one script tag to the site you already have, click the parts you want to manage, and edit them right on the page.

Version 0.1.0. Apache 2.0.

![Editing a heading right on the page, with the TeenyXS bar at the bottom](docs/edit-on-your-site.jpg)

## What it does

- **Edit on your own site.** Log in, open your site, click a heading or a paragraph, type, save.
- **Point and adopt.** Click any text or image on an existing page to bring it under the CMS. No HTML rewrite needed.
- **Suggest and approve.** Share links and AI tools can propose changes. Nothing goes live until you approve it.
- **One-page share links.** Let a client edit a single page or collection. No account, no password, and the link expires.
- **The usual CMS parts.** Pages, posts, custom collections, forms with a message inbox, media uploads, redirects.
- **Undo and backup.** The last 10 versions of every entry can be restored. The whole site downloads as one file.
- **SEO basics.** Sitemap, robots.txt, per-entry title and description, JSON-LD, RSS and JSON Feed.
- **A clean JSON API** and an **MCP endpoint** for AI tools, off until you switch it on.
- **No npm packages.** Plain JavaScript on the server and in the dashboard. No build step.

## Try it in one minute

You need [Node.js](https://nodejs.org) 22.13 or newer. Node 24 is the smoother choice (see "Good to know").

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

Optional settings, as environment variables:

| Name | What it does |
| --- | --- |
| `PORT` | Port to listen on. Default 8787. |
| `DATA_DIR` | Where the database and uploads go. Default `data`. |
| `DEMO` | `1` turns on demo mode. |
| `SETUP_KEY` | If set, creating the owner account asks for this key. Use it when the address is public before you finish setup. |
| `RESET_KEY` | Lets you set a new password from the login screen. See "Forgot your password?" below. |
| `TRUST_PROXY` | `1` when TeenyXS sits behind a reverse proxy, so it reads the visitor's address and `https` from the proxy headers. |

## Where you can host it

| Host | Database | Files | Status in 0.1.0 |
| --- | --- | --- | --- |
| Node.js on any server or VPS | SQLite file | Disk, up to 10 MB each | Tested |
| Docker | SQLite file in a volume | Volume | Config included, not tested yet |
| Cloudflare Workers | D1 | R2, or D1 for files up to 1 MB | Tested on Cloudflare's local runtime, not deployed yet |
| Netlify | Turso | Database, up to 1 MB | Config included, not tested yet |
| Vercel | Turso | Database, up to 1 MB | Config included, not tested yet |

"Not tested yet" means the files were written from each host's current docs, but nobody has deployed them. If one fails, please open an issue. The Cloudflare setup passes every check on `wrangler dev`, which runs the same engine as the real thing on your own computer.

Static-only hosts such as **GitHub Pages** cannot run the CMS, because they do not run server code. They can host your *website*, which then pulls its content from a TeenyXS running on any host above.

### Docker

```
docker compose up -d
```

Then open http://localhost:8787/admin/. Content lives in the `teenyxs_data` volume. This also works on Fly.io, Railway, Render, Coolify and similar, as long as you attach a persistent volume at `/data`.

### Cloudflare Workers

You need a free Cloudflare account.

```
npx wrangler login
npx wrangler deploy
```

Wrangler creates the D1 database on the first deploy. When it finishes it prints your address. Open it and add `/admin/`.

Files up to 1 MB are stored in D1. For bigger files, uncomment the `r2_buckets` line in `wrangler.jsonc` and deploy again.

### Netlify or Vercel

These hosts have no disk, so the content goes in a free [Turso](https://turso.tech) database.

1. Create a Turso database. Copy its URL (starts with `libsql://`) and create a token for it.
2. Put this folder in a GitHub repository and import it in Netlify or Vercel. No build command is needed.
3. In the site's environment variables, add `TURSO_URL` and `TURSO_TOKEN`.
4. Deploy, then open `/admin/` on your new address.

## Connect the site you already have

Add one line to your pages, just before `</body>`. Use the address where your TeenyXS runs.

```html
<script src="https://cms.example.com/embed.js"></script>
```

Then in the dashboard go to **Settings**, fill in "Address of your real site", and press **Edit on your site**. Your site opens with a small bar at the bottom.

- Press **Adopt** and click any text or image. It is now managed by TeenyXS.
- Click any outlined part to edit it in place.

Adopted parts are found again by their position on the page. If you later change the page layout, a part can lose its place. To make it permanent, add the attribute the bar suggests to that element:

```html
<h1 data-teeny="blocks/tagline">Shown until the content loads</h1>
```

More things you can drop in:

```html
<!-- One field of any entry -->
<div data-teeny="pages/about"></div>
<span data-teeny="team/mira" data-field="role"></span>
<img data-teeny="blocks/logo">

<!-- A list. The template is optional. {{name}} is escaped, {{{name}}} is HTML. -->
<div data-teeny-list="posts" data-limit="5">
  <template><article><h3><a href="{{url}}">{{title}}</a></h3>{{{body}}}</article></template>
</div>

<!-- A form made in the dashboard -->
<div data-teeny-form="contact"></div>

<!-- Set the page title, description and JSON-LD from an entry -->
<script src="https://cms.example.com/embed.js" data-page="pages/about"></script>
```

Whatever is already in your HTML stays visible if the CMS cannot be reached, so your site never goes blank.

You can do all of this without a mouse. Press Tab to move to an outlined part and Enter to edit it. Ctrl+Enter saves and Esc cancels.

## Share links and suggestions

In **Share links**, pick a page or a collection, choose "Suggest changes" or "Edit directly", and send the link. The person opens your site through it and edits on the page.

Suggestions show up under **Suggestions** with the current and the proposed text side by side. Approve or reject each one.

## Undo, backup and moving house

**Earlier versions.** Each time the title or content of an entry changes, the version before it is kept. Open the entry, then "Earlier versions", and press Restore. The last 10 are kept.

**Backup.** Under **Settings**, "Download backup" saves one file with your content, collections, forms, messages, redirects and uploaded files (up to about 25 MB of files on Node and Docker, 8 MB on the other hosts). Keep it private, because form messages are in it.

**Restore.** "Restore from a backup" replaces everything on the site with what is in the file. The file is checked first, and the swap happens in one step, so a damaged file changes nothing. Your login, tokens and share links stay as they are. This is also how you move from one host to another: download on the old one, restore on the new one. On Netlify and Vercel a backup has to be smaller than about 4 MB to restore, because of their upload limits.

## Forgot your password?

TeenyXS sends no email, so the way back in goes through your hosting settings:

1. Add a setting called `RESET_KEY` with any long value you make up. Restart, or deploy again.
2. On the login screen press "Forgot your password?" and type your email, that key and a new password.
3. Remove `RESET_KEY` again.

## The API

`GET /api/v1` lists every endpoint and collection, so start there.

```
GET    /api/v1/posts?limit=5&sort=-published_at
GET    /api/v1/posts?q=bread&fields=excerpt&filter[featured]=1
GET    /api/v1/posts/my-first-post
POST   /api/v1/posts                    { "title": "...", "fields": { "body": "..." } }
PATCH  /api/v1/posts/my-first-post      { "fields": { "excerpt": "..." } }
DELETE /api/v1/posts/my-first-post
POST   /api/v1/forms/contact            { "name": "...", "email": "...", "message": "..." }
```

Lists take `limit` (up to 100) and `offset` for paging, and return `total`.

Public content needs no token. For drafts and writes, create a token under **Settings** and send it as `Authorization: Bearer <token>`.

| Token access | Can do |
| --- | --- |
| Read | See drafts as well as published entries. |
| Suggest | Create drafts. Changes to published entries wait for your approval. |
| Write | Create, publish, change and delete entries. Upload files. |

A single entry also comes with a ready-made `meta` object (title, description, image, canonical address) and `jsonld`, so a frontend can put them straight into its `<head>`.

## SEO

- `/sitemap.xml` lists every published entry in a collection that has an address pattern, such as `/blog/{slug}`. Point to it from your site's own `robots.txt`.
- `/feed.xml` and `/feed.json` carry the latest posts.
- Each entry has a search title, description, sharing image and a "hide from search engines" switch.
- **Redirects** apply on the TeenyXS address. Your site can read the same list from `/api/v1/redirects`.

The embed script fills content in with JavaScript. Google runs JavaScript, but some crawlers do not. For pages where search matters most, read the API when you build or serve the page.

## AI tools

- `/llms.txt` describes the site and its content for AI crawlers.
- `/mcp` is an MCP endpoint. Switch it on under **Settings**, then give the tool the address and a token. It speaks the 2026-07-28 revision and still answers older clients.
- Give AI tools a **Suggest** token. They can draft and propose, and you stay in charge of what goes live.
- [AGENTS.md](AGENTS.md) explains the code layout for coding agents.

## Webhook

Under **Settings** you can add an address that gets a `POST` on every change (`entry.published`, `entry.updated`, `entry.deleted`, `suggestion.created`, `form.submitted`). It is handy for rebuilding a static site. If you set a signing secret, each request carries `X-TeenyXS-Signature: sha256=<hex>`, an HMAC of the body made with that secret.

## Good to know

- **Public content is cached for a minute** in the visitor's browser, and feeds and the sitemap for five. A change can take that long to show up for someone who just loaded the page. Editors always see the fresh version.
- **Node 22 prints a warning** that SQLite is experimental. It works. Node 24.15 and newer do not show it.
- **Finish setup right after deploying.** Until the owner account exists, anyone who finds the address could create it. Set `SETUP_KEY` if that worries you.
- **Passwords** are hashed with PBKDF2-SHA512, 100,000 rounds. That is the ceiling Cloudflare Workers allows.
- **Share and edit links** carry their pass after the `#` in the address. It is never sent to your web server, but scripts on that page can read it. Use short expiry times.
- **Content from share links and Suggest tokens is cleaned** down to plain formatting, links and images before it is stored.
- **One owner account.** There are no extra users or roles yet. Share links cover the "let a client edit" case.
- **Forms** stop simple bots with a hidden field and a timing check. There is no captcha.

## Tests

```
npm test
```

This runs every part of the API against an empty in-memory database. It needs nothing installed besides Node.

## License

Apache License 2.0. See [LICENSE](LICENSE). Copyright 2026 Webzing.

Changes are listed in [CHANGELOG.md](CHANGELOG.md). To report a security problem, see [SECURITY.md](SECURITY.md).
