# Notes for coding agents

TeenyXS is a small headless CMS. It has no npm dependencies and no build step. Keep it that way.

## Run and check

- Run: `node server.js --demo`, then open http://localhost:8787/admin/ (the demo login is prefilled).
- Syntax check a file: `node --check path/to/file.js`.
- Tests: `npm test`. They live in `test/api.test.js` and run the whole API against an in-memory database. Add a check there for anything you change in `src/`.
- The dashboard and the on-page editor have no automated tests. Click through `/admin/` and `/try/` after changing them.
- Cloudflare: `npx wrangler dev` runs the Worker locally with a local D1 database.
- Test data lands in `data/`. It is ignored by git. Never commit it.

## Layout

| Path | What is in it |
| --- | --- |
| `src/app.js` | `handle(request, env)`, the router. Every host calls this one function. |
| `src/core.js` | Who is asking (`authenticate`), what they may do (`level`), settings, rate limit, webhook. |
| `src/entries.js` | Read and write entries, the suggest-or-apply rule, earlier versions, the embed data call. |
| `src/manage.js` | Login and password reset, collections, forms, media, suggestions, tokens, redirects, backup, settings. |
| `src/site.js` | Sitemap, robots.txt, feeds, llms.txt, the API index. |
| `src/mcp.js` | The MCP endpoint. Tools call the JSON API with the caller's token. |
| `src/data.js` | Table definitions, built-in collections, demo content. |
| `src/util.js` | Small helpers, password hashing, HTML cleaning. |
| `src/turso.js` | Database adapter for hosts without a disk. |
| `server.js`, `worker.js`, `netlify/`, `api/` | One thin entry file per host. |
| `public/admin/` | The dashboard. Plain JavaScript that talks to `/api/v1`. |
| `public/embed.js`, `public/edit.js` | The script for the owner's site, and the on-page editor it loads for editors. |
| `public/try/` | A plain test page that stands in for the owner's site. |

## Rules that matter

- **Web standards only in `src/`.** No `node:` imports there. Use `fetch`, `crypto.subtle`, `Request`, `Response`. Node-only code belongs in `server.js`.
- **Every database uses the same five calls:** `db.all`, `db.get`, `db.run`, `db.init`, `db.batch`. Use `db.batch` for anything that writes many rows: Cloudflare's free plan allows only about 50 database calls per request. Write SQL that SQLite, D1 and Turso all accept. Keep bound parameters under 100 per query (a D1 limit).
- **Permissions live in `level()` and `auth.trusted`.** Do not add a second place that decides who may write.
- **Text from untrusted callers is cleaned before it is stored.** Formatted text goes through `safeHtml(html, old)`, where `old` is the text being replaced: only class names already on its tags are kept. Plain text and titles go through `noTags()`. "Untrusted" is anyone without `auth.trusted`, and everyone in demo mode.
- **Check a limit and write in one statement.** Use `addIfRoom()` in `src/core.js` or a single `INSERT ... SELECT ... WHERE`. A count followed by a separate insert lets two requests at once slip past the limit.
- **Dashboard requests need the `x-csrf` header.** A cookie without it counts as not logged in for writes.
- **Every content change goes through `applyPatch()`**, which is what keeps the earlier versions.
- **A new table with content in it** also belongs in `BACKUP` in `src/manage.js`, or backups will miss it.
- **Raise `SCHEMA_VERSION` in `src/data.js`** when you change a table, and make the change safe to run on an existing database. The upgrade steps sit in `init` in `src/app.js` and must be safe to run twice.
- **A new route that accepts a large body** also needs a line in the size check in `server.js`. Everything else is held to 2 MB there before the body is read.
- Keep the project small. If a change adds more than a few hundred lines, say so before building it.
- The version lives in `src/util.js` and `package.json`. Change both.

## Using a running TeenyXS

- `GET /api/v1` describes every endpoint and collection.
- `GET /llms.txt` lists the public content.
- `POST /mcp` is the MCP endpoint when the owner has switched it on. Tools: `get_site`, `list_entries`, `get_entry`, `create_entry`, `update_entry`.
- With a Suggest token, new entries are drafts and changes to published entries wait for the owner. Tell the user when that happens, because the change is not live yet.
- A Suggest token can make 60 changes in 10 minutes, and one save holds about 300,000 characters. A list takes at most 5 `filter[...]` terms. Past a limit the answer is a 429, 413 or 400 with a short message.
