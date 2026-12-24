# SEO and AI tools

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
- [AGENTS.md](../AGENTS.md) explains the code layout for coding agents.

[Back to the README](../README.md)
