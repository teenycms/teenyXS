# The API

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

Lists take `limit` (up to 100) and `offset` for paging, and return `total`. One request can carry at most 5 `filter[...]` terms.

Public content needs no token. For drafts and writes, create a token under **Settings** and send it as `Authorization: Bearer <token>`.

| Token access | Can do |
| --- | --- |
| Read | See drafts as well as published entries. |
| Suggest | Create drafts. Changes to published entries wait for your approval. |
| Write | Create, publish, change and delete entries. Upload files. |

A single entry also comes with a ready-made `meta` object (title, description, image, canonical address) and `jsonld`, so a frontend can put them straight into its `<head>`.

## Webhook

Under **Settings** you can add an address that gets a `POST` on every change (`entry.published`, `entry.updated`, `entry.deleted`, `suggestion.created`, `form.submitted`). It is handy for rebuilding a static site. If you set a signing secret, each request carries `X-TeenyXS-Signature: sha256=<hex>`, an HMAC of the body made with that secret.

[Back to the README](../README.md)
