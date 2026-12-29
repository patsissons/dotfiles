---
name: pockethost-app
description: How to build a web app backed by PocketHost/PocketBase — stack choice, where the frontend lives, PocketBase client setup, auth and OAuth, pb_hooks patterns and limits, collection rules, migrations, local dev and e2e against a pinned PocketBase, cron, custom domains. Use when creating or changing a PocketHost app's frontend, pb_hooks, pb_migrations, auth or local dev setup. Deploys, tokens and CI belong to the `pockethost` skill.
---

# Building apps on PocketHost

Last reviewed 2026-11-22. Distilled from the retired `pockethost-cli` scaffolder (archived 2026-11-22), keeping only
what the recent apps still do. Every pattern names the repo that shows it (all under
`~/src/github.com/patsissons/`), so read that repo when you need the real code. Deploys, tokens, CI, `remotes.json`
and the hook runtime (QuickJS) are covered by the **`pockethost`** skill; load it too before touching an instance.

## 1. Pick an architecture

| Shape | When | Reference |
| --- | --- | --- |
| **All on PocketHost.** A static SPA builds into `pb_public/`, PocketBase serves it (falling back to `index.html` for extensionless paths, so client-side routing works), and server logic lives in `pb_hooks/`. | The default. One instance, one deploy, no other host. | voting, daythatworks, cubby / cubby.fyi |
| **Worker frontend + private PocketBase.** A Cloudflare Worker serves the static assets and `/api`, and reaches PocketBase over REST as a dedicated superuser. Every collection rule is `null`, the `users` collection is dropped, and auth and OAuth run in the Worker. | You need real server code, SSR-like behaviour, edge features, or auth that PocketBase doesn't model. | irl.page |

PocketHost runs no server processes of its own: only `pb_public`, `pb_hooks` and `pb_migrations`. bazillion left
PocketHost for a Cloudflare Durable Object on 2026-11-22; its `backend/` is kept as a record.

PocketHost's CDN caches `pb_public` for about 4 hours. Hashed asset names cover that, but `index.html` itself can
lag behind a deploy (voting AGENTS.md).

## 2. Which options to pick

Short version: **Vite React + shadcn/ui + email/password + pnpm** is the right answer for most apps. Deviate only
when one of the reasons below applies.

### Framework (default: Vite React)

| Pick… | When… | Deploys to |
| --- | --- | --- |
| **Vite React SPA** (default) | No specific reason to pick something else. Simplest mental model, fastest builds, biggest ecosystem. | `pb_public` |
| **React Router 7+ (SPA mode)** | You want file-route conventions and typed routes while staying in React, or expect to add server rendering on another host someday. | `pb_public` |
| **SvelteKit (adapter-static)** | You prefer Svelte, or bundle size is a priority. | `pb_public` |
| **Next.js (static export)** | Your team is Next-native and wants Next conventions without server features. No image optimization, no server components at runtime. | `pb_public` (copy `out/` → `pb_public/`) |
| **Next.js (SSR)** | You genuinely need SSR/ISR/server components. The frontend lives on Vercel/Cloudflare and PocketHost serves only the backend. If you're unsure whether you need SSR, you don't — and consider the Worker shape above first. | External host + PocketHost backend |

No current app uses SvelteKit or Next.js. Vite React (voting) and React Router (daythatworks, irl.page) are the
paths that have actually been tested.

### Design system (default: shadcn/ui)

- **shadcn/ui** (default; voting, daythatworks, irl.page): you own the component source, the ecosystem is huge, and
  it suits AI-assisted iteration best.
- **daisyUI**: prototypes and hobby apps. You get themed components from CSS classes alone, with the least code to
  touch.
- **Tailwind only**: you're bringing your own component library and just want the utility layer.

Keep pages importing from a small `components/ui` set (button, input, label, card…) so the kit can be swapped by
replacing one directory.

### Auth (default: email + password)

- **Email + password**: works with zero external setup. Start here.
- **+ Email OTP**: for passwordless login or as a second MFA factor. It needs SMTP configured on the instance
  before codes send (https://pockethost.io/docs/smtp).
- **+ OAuth providers**: lower-friction signup. Each provider needs console credentials (see §4). If you add only
  one, make it Google.
- **MFA**: only for apps guarding sensitive data. It needs two enabled methods (e.g. password + OTP) and every
  login goes through both.
- **None**: fine for tools with no user accounts (voting).

### Package manager (default: pnpm)

Use pnpm unless you have a standing reason not to, pinned via `"packageManager": "pnpm@<ver>"` in package.json.
Pick bun if the team already runs bun everywhere, and npm for zero extra tooling (cubby).

### Custom domain (default: skip at first)

`<instance>.pockethost.io` is fine for development; add a domain when going to production (§10).

### Tooling conventions (irl.page, voting, daythatworks)

TypeScript, Tailwind v4, Vitest, Playwright e2e, ESLint flat config + Prettier. Scripts:
`validate:quick` (format check + typecheck + lint + unit), `validate` (+ e2e), `format-and-validate` (run before
commits). CI runs `validate` on PRs and pushes, and deploys only after it passes on `main` (irl.page
`.github/workflows/ci.yml` runs it inside the Playwright container, with the image version taken from the lockfile).

## 3. PocketBase client

In production the page origin *is* the backend. Use it unconditionally, so a local `.env` can never leak a dev URL
into a build (daythatworks `src/lib/pocketbase.ts`):

```ts
const url = import.meta.env.DEV
  ? import.meta.env.VITE_POCKETBASE_URL || window.location.origin
  : window.location.origin
export const pb = new PocketBase(url)
```

The alternative (voting `vite.config.ts`) is a Vite dev-server `proxy` of `/api`, `/_/` and every hook route to
the local PocketBase at `127.0.0.1:8090`, so the client always uses the origin.

Realtime: drop subscriptions once they can no longer change (voting stops listening to archived elections), and
resubscribe when the signed-in user changes (cubby `foundation/src/platform/index.js`).

## 4. Auth

**Method flags go in a migration** (daythatworks, cubby). Template: [templates/configure_auth.js](templates/configure_auth.js).

```js
const users = app.findCollectionByNameOrId('users')
users.passwordAuth.enabled = true
users.otp.enabled = false
users.mfa.enabled = false
app.save(users)
```

**OAuth2 redirect URI:** `https://<host>/api/oauth2-redirect`. Register the custom-domain version, and the instance
URL too while testing. There are two ways to configure providers:

1. **From secrets, in a hook** (daythatworks `pb_hooks/oauth.pb.js`). Template:
   [templates/oauth.pb.js](templates/oauth.pb.js). An `onBootstrap` hook reads `<PROVIDER>_CLIENT_ID` /
   `<PROVIDER>_CLIENT_SECRET` with `$os.getenv` and writes `users.oauth2.providers`. It lives in a hook rather than
   a migration because secrets usually get added *after* the first deploy, and a hook picks them up on the next
   restart without re-running a migration.
2. **Through the admin UI** (cubby: `/_/` → users → Edit collection → Options → OAuth2) or the admin API
   (bazillion `backend/apple_secret.sh`). If a deploy imports a schema JSON, it must keep the live `oauth2` block
   (bazillion `backend/deploy.sh`) or it wipes the provider config.

More auth patterns:
- Hide emails from other users with `onRecordEnrich` (daythatworks `pb_hooks/records.pb.js`).
- Dev-only login shortcuts sit behind an env flag that is never set in production: `DEV_AUTH` (daythatworks),
  `DEV_LOGIN` (irl.page).
- Guest users can be created through a custom route (daythatworks `pb_hooks/guest-auth.pb.js`).

## 5. Secrets

They live in the PocketHost dashboard → instance → Secrets, and hooks read them with `$os.getenv('NAME')`. Never
hardcode them. **Secrets are injected at process start, so adding or changing one needs a restart/power-cycle.**
When several apps share an instance, prefix secret names per app (`HELLO_*`; cubby `skills/deploy/SKILL.md`). Hooks
should fail cleanly when a secret is missing, by logging or returning a clean "not configured" response, rather than
crashing at boot.

## 6. Superusers

- **Admin Sync** (enable it on the instance in the dashboard) makes your pockethost.io login work at `/_/`. Operator
  scripts can sign in as that account (bazillion). The dashboard terminal can also create a superuser.
- A headless bootstrap from `INITIAL_ADMIN_EMAIL` / `INITIAL_ADMIN_PASSWORD` secrets is optional (daythatworks
  `pb_hooks/admin.pb.js`; template: [templates/admin.pb.js](templates/admin.pb.js)).
- The Worker shape uses a dedicated superuser per environment (irl.page README).
- Locally, the dev script runs `pocketbase superuser upsert <email> <password> --dir …` (irl.page
  `scripts/pocketbase.sh`, voting `scripts/pb.ts`, cubby `scripts/dev.mjs`).

## 7. pb_hooks

- Start each file with `/// <reference path="../pb_data/types.d.ts" />`, with the path pointing at the *local* data
  dir (`../.pb/pb_data/types.d.ts` in voting and cubby).
- In `onBootstrap((e) => { e.next(); … })`, call `e.next()` first, then touch the app.
- **Never `routerAdd` a route PocketBase already owns (e.g. `/api/health`, `/api/collections/…`). The instance
  panics at boot and crash-loops.** Use your own prefix (`/_voting/…`, `/_cubby/…`) or `/api/<app-specific>`.
- Every handler runs in its own context, so `require(...)` shared code *inside* the handler. Modules are cached
  until restart.
- **Hooks bypass collection rules.** Every public read in a hook or MCP tool must filter itself (e.g.
  `published = true`; voting AGENTS.md).
- No npm at runtime. To share TypeScript between the frontend and hooks, bundle `server/` + `shared/` to one
  CommonJS file with esbuild (target es2020) and an esbuild plugin that refuses npm imports. The committed
  `*.pb.js` files are then one-line `require`s (voting `scripts/build-hooks.ts`).
- Runtime: see the `pockethost` skill (Pocker edges run QuickJS with one shared global scope; docker edges run
  goja). voting's goja-safe rules are the conservative baseline that works everywhere: no `async`/`await` or
  generators, no `Intl`/`toLocaleString`, `URL`, `fetch` (use `$http.send`), `TextEncoder`, `structuredClone`,
  `.at()` or `replaceAll`; brace one-line `if (...) for (...)` bodies; PocketBase filters have no unary `!`.
- Hooks can be the server: rewrite `index.html` OG/SEO tags per route (`GET /{slug}` only, never `GET /`; voting
  `pb_hooks/pages.pb.js`, daythatworks `og.pb.js` / `seo.pb.js`), serve `llms.txt` / markdown for agents, or expose
  an MCP endpoint behind a bearer-token secret (voting `pb_hooks/mcp.pb.js`, cubby).
- To load nested app folders, use `$os.readDir` plus a try/catch per app so one broken app can't take down the
  instance (cubby `pb_hooks/apps.pb.js`).

## 8. Migrations and collection rules

- Name files `<unix-ts>_<what>.js` (cubby: `<ts>_app_<name>_<what>.js`). Never edit a migration that's already
  merged or deployed; add a new one (irl.page AGENTS.md).
- Migrations run on instance start, so a deploy that adds one needs `--restart` (`pockethost` skill). Instances
  automigrate dashboard edits into `pb_migrations/` on the server, so pull those into the repo before deploying, or
  the deploy deletes them (`pockethost` skill). Locally, irl.page runs `serve --automigrate=0` so admin-UI edits
  never write migration files.
- Rule defaults (cubby `skills/new-app/SKILL.md`): list/view `""` (everyone); create
  `"@request.auth.id != ''"` (add `&& @request.body.user = @request.auth.id` to enforce authorship); update/delete
  owner-only (`"user = @request.auth.id"`) or `null`. Server-only collections use `null` everywhere (irl.page).
- Settings such as per-IP rate limits and trusted proxy headers can go in a migration too (daythatworks
  `pb_migrations/1700000007_proxy_and_rate_limits.js`).
- JSON fields read back via `getString` + `JSON.parse` in hooks, and the API returns their keys sorted (voting).
- Types: zod schemas in `shared/` (voting) or hand-written types (irl.page) are the norm. `pocketbase-typegen`
  against a running instance still works (daythatworks `typegen` script) if you want generated record types.

## 9. Local dev and e2e

Run a **pinned, downloaded PocketBase** locally rather than developing against the live instance:
- A script pins the version, downloads the binary, then runs
  `serve --dir … --hooksDir … --migrationsDir … --publicDir … --hooksWatch`. Pass every dir explicitly: by default
  they resolve relative to the *binary*, not the cwd. References: voting `scripts/pb.ts`, irl.page
  `scripts/pocketbase.sh` (runs `migrate up` first), cubby `scripts/dev.mjs`.
- Keep local data in a gitignored dir (`.pb/pb_data` or `pocketbase/pb_data`).
- **e2e** gets its own throwaway data dir on a second port, wiped and seeded on every run (irl.page
  `pocketbase/pb_data_e2e` on 8191 via `playwright.config.ts`; voting `--e2e` → `.pb/e2e_data`). Exclude
  `pb_data_*` from deploys (`pockethost` skill).
- Keep the pinned version close to the instance's PocketBase version (`pockethost remote status` shows it).

## 10. Cron, rate limits, custom domain

- **PocketHost hibernates idle instances, so in-process `cronAdd` is unreliable.** Pair each job with a
  GET route and a dashboard webhook (instance → Webhooks, e.g. `@minutely`) that calls it (voting `/_voting/fetch`,
  cubby `/_cubby/cron/sweep`, bazillion `tick.pb.js`).
- PocketHost rate-limits `/api` at 50 requests per 10 s per IP and 1,000 per hour. Seeding or bulk-write scripts
  must pace themselves and honour `Retry-After` (voting `scripts/lib/pb-client.ts`).
- **Custom domain:** CNAME the host to `<instance>.pockethost.io` (an apex domain needs CNAME flattening, which
  Cloudflare does free), then add the domain in the dashboard → instance → Settings; verification is automatic. Add
  the new OAuth redirect URI to every provider (cubby.fyi `skills/deploy/SKILL.md`). For the SSR / external-frontend
  shape, a `db.<domain>` CNAME to the instance gives a same-site backend.
