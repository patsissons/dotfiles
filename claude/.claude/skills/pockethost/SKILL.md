---
name: pockethost
description: How to work with PocketHost instances (deploy, pull, logs, restart, tokens, CI) using the official `pockethost` CLI, plus notes on PocketOne. Use for any task that touches a PocketHost / pockethost.io instance, pb_hooks / pb_migrations / pb_public deploys, PocketHost API tokens, or CI deploy workflows — and whenever you see phio, `.phioconfig`, `PHIO_*` secrets, SFTP (ftp.pockethost.io:2222) or `npx pockethost` in a repo, since those are legacy and need migrating.
---

# PocketHost: CLI, tokens, CI, PocketOne

Last reviewed 2026-11-21. PocketHost is changing quickly. When this skill and the CLI disagree, the CLI wins: check
`pockethost --help`, `pockethost <cmd> --help` and the release notes at
https://github.com/pockethost/pockethost/releases, then update this file.

For building the app itself (stack, auth, hooks, client, migrations, local dev, domains), load the `pockethost-app` skill.

## The standard tool (and what's dead)

| Tool | Status |
| --- | --- |
| **`pockethost` Go binary, v5+** (a full PocketOne build with PocketHost commands) | **The standard for all our PocketHost projects.** It's pre-release as of 2026-11-21 (`v5.0.0-alpha.8`) but it's the only CLI that works against PocketHost. |
| npm `pockethost` 4.x (`npx pockethost@latest`, `npm i -g pockethost`) | **Broken against PocketHost as of v5.0.0-alpha.8 (2026-11-21).** It removed the mothership `/api/pat/*` routes and the `/_ph/deploy/v1` deploy path that it used. Verified 2026-11-21: with the new `pbt_` tokens, `list`, `show` and `secrets` fail with "API token's scopes … don't allow this request", and `files` and `pull` get HTML back. Don't write new guidance or CI around it. npm still tags 4.3.0 as `latest`, so `npx pockethost@latest` gets the broken one. |
| `phio` (the npm CLI's old name) | Legacy. Uses username/password plus an ed25519 deploy key over SFTP. |
| SFTP / FTP (`ftp.pockethost.io:2222`, Account → Keys) | **Sunset on 2027-02-06**: port 2222 closes and SSH keys stop working (https://pockethost.io/blog/sftp-sunset). Don't add new SFTP usage. |

Install (macOS): `npm rm -g pockethost phio` first, because whichever `pockethost` comes first on PATH wins, then
`brew install pockethost/tap/pockethost`. You can also use `curl -fsSL https://pockethost.io/install.sh | sh`
(it installs to /usr/local/bin, or set `POCKETHOST_INSTALL_DIR`). Upgrade with `brew upgrade pockethost` or `pockethost upgrade`.
Check `pockethost --version` reports 5.x before relying on anything below.

Docs: https://pockethost.io/docs/cli · https://pockethost.io/docs/deploy-from-ci

## Commands (v5)

- `pockethost link <url> [token]`: makes the instance this folder's remote, signs in, and writes
  `.pocketbase/remotes.json`. Use `--name <remote>` for several remotes (e.g. staging). Commit `remotes.json` (CI
  needs it). Check it holds no token before committing.
- `pockethost remote add <name> <url>`: like `link` but doesn't sign in. Verified 2026-11-21: `remotes.json` holds only
  `{default, remotes: {name: {url}}}`, never a token, so it's safe to commit. Saved logins go to the config dir
  (`P1_CONFIG_DIR`).
- `pockethost login [remote]` / `logout`: signs in with a browser, `--device` when there's no browser, or a token
  via `--token` / `--token-stdin`. There are no `--email`/`--password` flags (it prompts for a superuser login only
  when a remote has no OAuth). For PocketHost, use an account token.
- `pockethost remote whoami | status`: who you are and what contracts the remote offers, and whether it's running
  plus its PocketBase version. Both are read-only and work with the read-only token. **`whoami` printed
  `scopes: all` even for the read-only token**, so don't use it to judge a token's access.
- `pockethost clone <url> [dir]`
- `pockethost deploy [remote]`: flags `--dry-run`, `--out <dir>`, `-v`, `-i/--include`, `-e/--exclude`,
  `--no-node-modules`, `--restart`, `--force`.
- `pockethost dev [remote]`: two-way sync plus a log stream. Uploads about 0.5 s after each save, `r`+Enter restarts,
  conflicts go to `.pocketone/conflicts/`, and `.pocketoneignore` excludes files. Don't run it from an agent; it's
  interactive and long-lived.
- `pockethost pull [remote] [paths…]`: never downloads pb_data.
- `pockethost logs [remote]`: last 100 lines, then follows. From an agent, wrap it in `timeout`.
- `pockethost restart [remote]` · `pockethost remote list | status | default <name>`
- Also from PocketOne: `serve`, `pages`, `superuser`, `upgrade`.

Instance settings: verified against `--help` on 5.0.0-alpha.8 (and the alpha.9 and alpha.10 release notes, 2026-11-22: still no power command; `remote instance` has only `watch`), there's **no** instance list, power, PocketBase
version, domain, **secrets**, cron webhooks, or create/delete command, so those are **dashboard-only** for now.
The npm 4.x CLI had them, but it no longer works. `pockethost token` manages a *local* PocketOne app's tokens
(`--dir pb_data`), **not** PocketHost account tokens. `pockethost remote settings|vacuum|mail|…` work only on remotes
that offer those contracts: cubby-fyi (a docker edge on PocketBase 0.39.11) offers only `deploy/v1` and `remote/v1`.
Re-check `--help` after each `brew upgrade pockethost`.

### Deploy semantics (these replace every phio and SFTP workaround)

- Deploy sends every `pb_*` folder except pb_data, plus `package.json`, `bun.lock`/`bun.lockb`, `patches/`, and the
  **production `node_modules`** (dependencies only, not devDependencies). Run `npm ci` or `pnpm i` first.
  It never sends pb_data, `.git*` files or symlinks. **Other `pb_data*` folders are sent** (e.g. a `pb_data_e2e`
  test DB matches `pb_*`): pass `--exclude 'pb_data_*,pb_data_*/**/*'`.
- **The local folder is the source of truth.** Files on the instance in pb_hooks, pb_migrations or pb_public that
  aren't local get removed, so hand-cleanup over SFTP is no longer needed. Before the first deploy of a migrated
  project, check that PocketHost's own files (`pb_hooks/_ph_*`, `pb_migrations/*_pockethost_*`) aren't about to be
  removed. `--dry-run` can't show this (see below); use `pockethost pull <url>` into a scratch folder to see what's
  on the instance. Verified 2026-11-21 (irl, a Pocker-era instance): `pull` returned only the project's own
  migrations, with no `_ph_*` or `*_pockethost_*` files, so a deploy removed nothing unexpected there.
- **Pull instance-generated migrations into the repo before the first v5 deploy.** Instances automigrate, so
  dashboard or API schema edits write `pb_migrations/*.js` on the instance, and a deploy deletes any of those the repo
  lacks. bazillion (2026-11-21) committed its instance's one generated migration for this reason. Diff
  `pockethost pull <url> pb_migrations` (in a scratch folder) against the repo first.
- To keep a deploy away from local dev files (see the next two points), copy just the folders to ship (e.g.
  `pb_migrations`) into a `mktemp -d` folder and run `pockethost deploy <url> --restart` from there. irl.page's
  `scripts/pocketbase-deploy.sh` does this.
- **`--dry-run` never contacts the server** (verified 2026-11-21 on alpha.8): it passes with a fake token or none,
  so it can't validate a token or show remote deletions. To test a token, use read-only `timeout 12 pockethost logs
  <url>` (a bad token prints `unauthorized: sign in first`). Run it from a scratch folder; see the next point.
- **Any v5 command boots PocketOne in the current folder** (verified 2026-11-21 on alpha.8): it writes `tsconfig.json`
  and `types.d.ts` there, and creates `pb_data/` or, when one already exists (a local dev DB), adds PocketOne's
  extension system collections (`_agent_chat_*`, `_bulkmail_*`, `_api_tokens_*`, `_extension_migrations`) to it.
  Stock PocketBase 0.40.x still starts with them. Gitignore or clean these up in project folders.
  Seen 2026-11-22: `pockethost --help` run after `cd` into a scratch folder still wrote `pb_data/`, `tsconfig.json` and
  `types.d.ts` into the repo root, so check `git status` after any v5 command, even `--help`.
- Deploy **stops if files changed on the instance** since the last deploy. Fix it with `pockethost pull` then deploy,
  or use `--force`. CI deploys skip this check because there's no earlier deploy record.
- Migrations and package changes apply on restart: use `deploy --restart` or `pockethost restart`.
- Uploads are content-hashed (only changed files are sent) and the file set is swapped in atomically.
- pb_data is never touched. Use Settings → Backups, or PocketOne PITR.
- To remove a bad migration, delete it locally and run `pockethost deploy --restart`.
- PocketHost runs hooks in a sandbox: PocketBase's JS has no Node built-ins (fs, crypto, Buffer) and understands only
  CommonJS. Bundle such packages into one pb_hooks file with esbuild `--bundle --format=cjs --platform=neutral`.
- **Runtime change (v5.0.0-alpha.4):** hooks on "Pocker" edges run on **QuickJS instead of goja**. All hook files
  share **one global scope**, so duplicate top-level names across `*.pb.js` files can collide. Handlers may be async,
  and each instance's JS has a 64 MiB memory cap. If hooks misbehave after a deploy, check this first.

## Tokens

Tokens are created **only by the user**, in the dashboard: https://pockethost.io/account/tokens → "Create token".
A token can't create tokens, manage SSH keys, delete instances, change billing or sign in to the dashboard.

- Format: `pbt_…` (new). Old `ph_pat_…` tokens migrate on first use, but **PocketHost cleared all old tokens in
  November 2026**, so expect to need new ones.
- Access: "Deploy + read" (scope `instances`) or read-only (scope `instances:read`, which can pull and read logs
  but not deploy or restart).
- Instances: specific ones or all. **A token's instance list can't be edited.** To change it, create a new token
  and revoke the old one.
- Expiry: 90 days by default, or 30 days, 1 year, or no expiry. The value is shown once. Revocation takes effect
  within about 30 s.
- Environment variables read by the **v5 binary**: `P1_TOKEN`, plus `P1_TOKEN_<REMOTE>` (e.g. `P1_TOKEN_STAGING`)
  for a named remote, which wins over `P1_TOKEN`. `P1_CONFIG_DIR` overrides the config directory. v5 does **not**
  read `POCKETHOST_TOKEN`; only the dead npm CLI did, and the SFTP sunset blog post still says it, which is stale.

### Which token to use

1. **Preferred: a dedicated per-project token.** One token per repo, scoped to that project's instance(s) only:
   "Deploy + read" for CI, named like `<repo> GitHub Actions`, with a 1-year expiry (note the renewal date in the
   project memory). Ask the user to create it, since you can't. Then have them store it:
   - GitHub Actions: `gh secret set P1_TOKEN -R patsissons/<repo>` (the user pastes it at the prompt; never pass
     the value on the command line yourself). **Not through Claude Code's `!` prefix**: it has no TTY, so `gh` reads
     empty stdin and silently stores an **empty** secret (happened 2026-11-21; CI then saw `P1_TOKEN: ` empty).
     Have the user run it in their own terminal, or pipe it from the gitignored env file:
     `! grep '^P1_TOKEN=' .env | cut -d= -f2- | tr -d '"' | gh secret set P1_TOKEN`.
   - Local: `pockethost link https://<instance>.pockethost.io --token-stdin`, or the project's gitignored env file
     as `P1_TOKEN`.
2. **Temporary fallback until a project has its own token: `~/.pockethost.env`.** It holds two account-wide
   tokens (all instances):
   - `P1_TOKEN_FULLACCESS`: full "Deploy + read" (`instances`) on **every instance**.
   - `P1_TOKEN_READONLY`: read-only (`instances:read`) on every instance.
   - Ignore the commented-out (`#POCKETHOST_TOKEN`, `#POCKETHOST_READONLY_TOKEN`) lines. They're dead tokens that
     PocketHost already cleared and that will be removed from the file.
   - The file deliberately doesn't set plain `P1_TOKEN`, so sourcing it grants nothing by itself. Pick a token per
     command:
     ```bash
     set -a; . ~/.pockethost.env; set +a
     P1_TOKEN="$P1_TOKEN_READONLY" pockethost logs                 # read: default to the read-only token
     P1_TOKEN="$P1_TOKEN_FULLACCESS" pockethost deploy --restart   # write: only when the task needs it
     ```
   - **Never name a remote `fullaccess` or `readonly`.** v5 reads `P1_TOKEN_<REMOTE>` automatically, so a remote
     with either name would silently pick up one of these account-wide tokens. Don't add a plain `P1_TOKEN=` line
     to this file either.
   - Verified 2026-11-21 (alpha.8, cubby-fyi): the read-only token works through `P1_TOKEN` for `remote whoami`,
     `remote status`, `pull --dry-run` and `logs`. Whether it's refused on writes hasn't been tested, so don't test
     that against production.
   - **Use the read-only token unless the task writes.** The full token reaches every instance, so name the
     instance or remote explicitly on every write.
   - **Never** print these values, commit them, copy them into a repo's `.env`, or set them as CI secrets. CI always
     gets a dedicated per-project token. If a task would need one of these in CI, stop and ask the user to create a
     project token.

## CI (GitHub Actions)

```yaml
on:
  push:
    branches: [main]
jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      # - run: npm ci        # only if the project ships node_modules
      - name: Install pockethost
        run: curl -fsSL https://pockethost.io/install.sh | sh
      - name: Deploy to PocketHost
        env:
          P1_TOKEN: ${{ secrets.P1_TOKEN }}
        run: pockethost deploy --restart
```

- This needs `.pocketbase/remotes.json` committed (from `pockethost link`), or pass the URL:
  `pockethost deploy https://<instance>.pockethost.io --restart`.
- For per-branch instances: `pockethost deploy https://myapp-${{ github.ref_name }}.pockethost.io --restart`.
- **Pin the version while v5 is alpha.** Reference implementation: **irl.page** (migrated 2026-11-21).
  Its `.github/workflows/ci.yml` downloads `pockethost_${VERSION}_linux_amd64.zip` from GitHub Releases, checks a
  pinned SHA256 with `sha256sum -c`, and adds it to `$GITHUB_PATH`. Its `scripts/pocketbase-deploy.sh` reads
  `P1_TOKEN` from the environment, then `.env`, then the saved login. Copy that pattern rather than `install.sh`,
  which installs the latest.
- If the workflow is gated on secrets existing (the cubby template does this), gate on `P1_TOKEN`.

## Migrating a project off phio / SFTP / npm `pockethost`

For each repo:

1. Ask the user for a dedicated token (see above) and set `P1_TOKEN` as a repo secret.
2. Locally: `pockethost link https://<instance>.pockethost.io` and commit `.pocketbase/remotes.json`. Remove
   `.phioconfig`, `.pockethostconfig`, `package.json` → `phio`/`pockethost.instanceName`, and the
   `.ftp-deploy-sync-state.json` gitignore entries once nothing reads them.
   - Careful: the npm 4.x CLI **silently renames a gitignored `.phioconfig` to `.pockethostconfig`** the first time
     it runs in a repo. Don't run the npm CLI in project folders.
3. If anything was edited directly on the server: `pockethost pull` first, so the deploy doesn't wipe it.
4. Rewrite CI: drop `npm install -g phio tsx`, the "Restore phio deploy key" steps, `PHIO_USERNAME`,
   `PHIO_PASSWORD`, `PHIO_INSTANCE_NAME`, `PHIO_DEPLOY_KEY[_PUB]`, any `PHIO_PROJECT_DIR` / `POCKETHOST_PROJECT_DIR`
   pinning, and manual power-cycle steps. Use the CI recipe above. After a green run, the user can delete the old
   secrets and the Account → Keys entry.
5. Update `package.json` scripts (`pb:deploy` and similar), README, AGENTS.md / CLAUDE.md, and any project skills.
6. First deploy: `--dry-run`, then a real deploy, then verify the live app plus `pockethost logs` (with `timeout`).
7. Check pb_hooks for QuickJS global-scope collisions (see above).
8. Record the token's name and expiry in the project memory.

**pb_data access is gone from the CLI.** v5 has no `power` command and `pull` never downloads pb_data, so
scripts like `npx pockethost@4.3.0 power off … && pull pb_data/data.db` (bazillion's cutover) have no v5
equivalent. Use one of these instead:
- **PocketBase's own backups API, as an instance superuser** (preferred: no power-off, consistent snapshot):
  `POST /api/backups`, then download it with a file token. This is the dashboard's Settings → Backups.
- **Power off in the dashboard by hand, then SFTP** (`-P 2222`, the account's registered key). This only works until
  2027-02-06.

Mothership REST workarounds (account email/password login to `pockethost-central.pockethost.io`, then
`PUT /api/instance/{id}` for power or secrets, as in the phio-era CI of voting, daythatworks and cubby) **still worked
on 2026-11-21**: voting's CI power-cycled at 17:48 UTC. They're undocumented, though, and v5 is changing the mothership
quickly (instance ownership moved to `instance_owners`), so treat them as liable to break at any time. Don't build new
ones; use the dashboard, or a CLI command if v5 adds one.

## PocketOne (https://pockethost.io/blog/pocketone)

- An MIT-licensed community fork of PocketBase run by PocketHost: https://github.com/pockethost/pocketone. It was
  renamed from "PocketBase Community Edition" on 2026-11-13. It isn't affiliated with or endorsed by upstream
  PocketBase. It's at `0.0.1-alpha.x` (alpha.11 on 2026-11-21, on PocketBase v0.42.3).
- **The v5 `pockethost` binary *is* PocketOne plus PocketHost commands**, so every `pocketone` command also works as
  `pockethost <cmd>`. A separate install (`brew install pockethost/tap/pocketone`) is only needed for running
  PocketOne apps elsewhere.
- PocketHost instances now run on PocketOne. "Pocker" edges run many instances in one Go process with sandboxed JS;
  older "docker" edges also exist.
- Built-in extensions that PocketHost instances now get:
  - point-in-time restore (Litestream; `pocketone pitr restore` or Settings → Backups)
  - **Pages** (formerly PocketPages; `pb_pages`, `pocketone pages create myapp`)
  - an **MCP endpoint at `https://<instance host>/mcp`**, which agents can connect to
  - bulk mail, API tokens with OAuth, and an OAuth server
  - S3 redirects and S3 fallback storage
  - WASM modules in pb_hooks, and Agent / Agent Chat (off until configured)
- Instances also accept their **own** superuser API tokens on the deploy API (deploy scope `deploy`, read scope
  `deploy:read`), so `pockethost login <instance URL>` can sign in as an instance superuser. Prefer account tokens
  from /account/tokens for CI.
- `pocketone serve --dev` catches outgoing mail in-process at http://127.0.0.1:8025, which is useful for local
  auth-flow testing.
- It runs existing pb_data, pb_hooks and pb_migrations as-is, which makes it a candidate local dev server matching
  PocketHost's runtime more closely than stock PocketBase (QuickJS, extensions).
