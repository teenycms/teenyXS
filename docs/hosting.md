# Hosting TeenyXS

On your own computer or server, `node server.js` is all it takes. This page covers the settings and the other hosts.

## Settings

Optional settings, as environment variables:

| Name | What it does |
| --- | --- |
| `PORT` | Port to listen on. Default 8787. |
| `DATA_DIR` | Where the database and uploads go. Default `data`. |
| `DEMO` | `1` turns on demo mode. |
| `SETUP_KEY` | If set, creating the owner account asks for this key. Use it when the address is public before you finish setup. |
| `RESET_KEY` | Lets you set a new password from the login screen. See [Forgot your password?](backup-and-passwords.md#forgot-your-password). |
| `TRUST_PROXY` | `1` when TeenyXS sits behind a reverse proxy, so it reads the visitor's address and `https` from the proxy headers. |

## Where you can host it

| Host | Database | Files | Status in 0.2.0 |
| --- | --- | --- | --- |
| Node.js on any server or VPS | SQLite file | Disk, up to 10 MB each | Tested |
| Docker | SQLite file in a volume | Volume | Config included, not tested yet |
| Cloudflare Workers | D1 | R2, or D1 for files up to 1 MB | Tested on Cloudflare's local runtime, not deployed yet |
| Netlify | Turso | Database, up to 1 MB | Config included, not tested yet |
| Vercel | Turso | Database, up to 1 MB | Tested |

"Not tested yet" means the files were written from each host's current docs, but nobody has deployed them. If one fails, please open an issue. The Cloudflare setup passes every check on `wrangler dev`, which runs the same engine as the real thing on your own computer.

Static-only hosts such as **GitHub Pages** cannot run the CMS, because they do not run server code. They can host your *website*, which then pulls its content from a TeenyXS running on any host above.

## Docker

```
docker compose up -d
```

Then open http://localhost:8787/admin/. Content lives in the `teenyxs_data` volume. This also works on Fly.io, Railway, Render, Coolify and similar, as long as you attach a persistent volume at `/data`.

## Cloudflare Workers

You need a free Cloudflare account.

```
npx wrangler login
npx wrangler deploy
```

Wrangler creates the D1 database on the first deploy. When it finishes it prints your address. Open it and add `/admin/`.

Files up to 1 MB are stored in D1. For bigger files, uncomment the `r2_buckets` line in `wrangler.jsonc` and deploy again.

## Netlify or Vercel

These hosts have no disk, so the content goes in a free [Turso](https://turso.tech) database.

1. Create a Turso database. Copy its URL (starts with `libsql://`) and create a token for it.
2. Put this folder in a GitHub repository and import it in Netlify or Vercel. No build command is needed. On Vercel, set the preset to "Other", not "Node".
3. In the site's environment variables, add `TURSO_URL` and `TURSO_TOKEN`.
4. Deploy, then open `/admin/` on your new address.

Pick the function region closest to your Turso database (on Vercel: Settings, Functions, Function Region). Left on the default, every request can cross an ocean twice and take over a second.

[Back to the README](../README.md)
