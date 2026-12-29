---
name: chrome-devtools
description: Drive a browser through Chrome DevTools with the `chrome-devtools` CLI, in one of three modes - sandbox headless (default, throwaway Chrome with no window), sandbox headful (throwaway Chrome in a visible window, for steps the user does by hand), or profile (attach to the user's running Cra browser with their real logins). Use when the user says "chrome devtools", "devtools", "headless browser", "sandboxed browser" or "cdt", or wants to scrape or read a page, take a screenshot, fill a form, inspect console or network activity, run a performance trace or Lighthouse audit, or automate a logged-in site from the shell. Not for the Claude in Chrome extension (`mcp__claude-in-chrome__*` tools), which has its own skill.
---

# Chrome DevTools sessions

Last reviewed 2026-12-28 against `chrome-devtools-mcp` 1.17.0, Chrome 159 and Cra 1.0.6. When this file and the CLI
disagree, the CLI wins: check `chrome-devtools --help` and `chrome-devtools <tool> --help`, then update this file.

Two pieces:

- `~/.claude/skills/chrome-devtools/scripts/cdt` starts and stops sessions and picks the browser for the mode.
- `chrome-devtools <tool> ... --sessionId=<id>` does the work in the page. `cdt` does not wrap it.

## Setup and sanity check

`SETUP.md` (next to this file) has first-time setup, how to set up and bind a preferred browser, and playbooks P1 to
P10. Read it when any of these applies; otherwise skip it.

- **Something fails or the user says it isn't working:** run `cdt doctor` before guessing. It reads state only. Each
  `FAIL` or `warn` line names its playbook. Add `--live`, `--headful` or `--profile` to test that mode for real
  (`--headful` shows a window briefly; `--profile` makes the browser ask the user to Allow).
- **First use on a machine, or after a browser or CLI update:** `cdt doctor --live`.
- **The user wants a different browser:** follow "Setting up your preferred browser" in `SETUP.md`: add it to
  `config.json`, `cdt probe <name> --save`, then `cdt bind <mode> <name>`. Don't edit `modes` by hand.

A warning only matters for the mode it names. "Remote debugging is off" doesn't block sandbox work.

## Pick the mode

| Mode | Start with | Browser | Use when |
| --- | --- | --- | --- |
| **sandbox headless** | `cdt start` | Chrome, temp profile, no window | The default. Anything that doesn't need the user's logins or eyes. |
| **sandbox headful** | `cdt start --headful` | Chrome, temp profile, visible window | The user says "headful", "show me", "let me watch", or has to do a step by hand (captcha, login, 2FA). |
| **profile** | `cdt start --profile` | Cra, the user's running browser | The user says "my profile", "logged in", "my account", "in Cra". Always headful. |

Use sandbox headless unless the user asks for something else or the site has an override (next section). Don't move
to profile mode on your own because a page wants a login: say so and let the user choose between profile mode,
logging in by hand in sandbox headful, and a site override so it's profile mode from then on.

"Profile" always means headful. "Headful" by itself still means sandbox headful, unless the site's override says
profile.

There is no headless profile mode. `cdt start --profile --headless` is refused: a real profile can only be reached by
attaching to the browser the user already has open.

`--browser <name>` overrides the browser for one run; `cdt browsers` shows the bindings, which live in `config.json`.

## Site overrides and pacing

`config.json` holds the pacing defaults and per-site overrides. A domain covers its subdomains (`reddit.com` covers
`old.reddit.com`); the most specific domain wins.

```json
"pacing": { "minIntervalSeconds": 3, "maxConcurrentPages": 2 },
"sites": {
  "reddit.com": { "mode": "profile", "minIntervalSeconds": 10, "maxConcurrentPages": 1 },
  "vancouverisawesome.com": { "mode": "sandbox-headful" }
}
```

Every field of a site is optional. `cdt sites` lists them, `cdt site <url>` shows what applies to a URL, and
`cdt site set <domain> [--mode M] [--interval SECONDS] [--pages N]` / `cdt site rm <domain>` change them (pass
`default` as a value to drop one field). Use those commands; don't edit `sites` by hand.

**Mode.** `cdt open <url>` with no mode flag uses the site's `mode`, and says so in a `note:` line. A flag on the
command (`--headless`, `--headful`, `--profile`) or an instruction from the user for this task wins over the
override. A `profile` override is the user's standing choice for that site, so use it without asking; the profile
mode rules below still apply in full. If the profile browser can't be attached (not running, remote debugging off,
Allow not clicked), say so and stop. Don't fall back to a sandbox by yourself: the site was marked profile because
it needs the login.

Add or change a `profile` override only when the user asks for it. `cdt open` adds `sandbox-headful` overrides by
itself when a verification check only passes in a visible window.

**Pacing.** The aim is to load pages no faster than a person reading them would, and never to be the reason a site
slows down or blocks the user's address.

- `minIntervalSeconds` is the minimum gap between two page loads on the same site (default 3 s). `cdt open` waits
  for it by itself. Every other load does not, so put `cdt pace <url> &&` in front of it:
  `~/.claude/skills/chrome-devtools/scripts/cdt pace "<url>" && chrome-devtools navigate_page 2 --url "<url>" --sessionId=<id>`.
  That covers `navigate_page` (including reload), `new_page`, and clicks that load a new page. The gap is tracked
  per site across sessions and modes, so parallel calls queue up.
- `maxConcurrentPages` is how many pages of one site may be open at once in a session (default 2). `cdt open`
  refuses to go over it in sandbox modes. In profile mode it can't tell your tabs from the user's, so keep to the
  limit yourself: work in one tab and `navigate_page` it from URL to URL.
- Load pages one after another. Don't fan a site out across parallel Bash calls, sessions or subagents.
- Load as few pages as the task needs. Read a listing page before opening its items, and open only the items that
  matter. Prefer one page that has everything (a feed, an index, a "view all") to many small ones.
- If a site answers 429 or 503, shows a rate-limit or "too many requests" page, or starts showing verification
  checks mid-task: stop loading, wait at least 60 s (or the `Retry-After` time if the page gives one), then carry
  on at double the interval. If it happens a second time, stop and tell the user.
- Never reload in a loop to wait for something. Poll inside the page with `evaluate_script`.
- The user can change the pace for a task ("go slower", "one page a minute", "this is my own server, go as fast as
  you like"): follow that for the task, with `sleep` between loads when they ask for more than the configured gap.
  Make it permanent with `cdt site set <domain> --interval N` only when they ask for that.
- Pacing applies to page loads. Snapshots, scripts and screenshots of a page that is already open cost the site
  nothing and need no gap.

## Workflow

```bash
~/.claude/skills/chrome-devtools/scripts/cdt open "https://example.com"
# prints: session=c0de-5b01 page=2 mode=sandbox-headless title=...
chrome-devtools take_snapshot 2 --sessionId=c0de-5b01                    # elements with uids
chrome-devtools click 2 1_7 --sessionId=c0de-5b01
~/.claude/skills/chrome-devtools/scripts/cdt stop --session c0de-5b01
```

**Write the commands literally, as above.** `~/.claude/settings.json` allows `chrome-devtools *` and
`~/.claude/skills/chrome-devtools/scripts/cdt *` without a permission prompt, and the rules match on the text of the
command. A command that starts with a variable (`$CDT open ...`), a `cd`, or an assignment doesn't match and will
prompt. Chaining with `&&` or `;` is fine when every part is one of these two commands; pipes into `jq`, `grep` or
`sed` may prompt, so read the command's output directly, or use `--filePath` on the tools that have it (`take_snapshot`,
`take_screenshot`) and then the Read tool.

**Load pages with `cdt open <url>`**, adding `--headful` or `--profile` for those modes. It starts or reuses the
session, applies the site's override and pacing, opens the URL in a new page, and deals with verification pages so
you don't have to. Use the `session=` and `page=` it prints; the mode can differ from the default if the site has an
override or it had to fall back to a visible window. `cdt start` plus `new_page` is the manual equivalent, for when you want a session with no page yet.

Keep it moving without the user:

- Reuse sessions and pages. Every `cdt open` loads the URL again in a new page, so call it once per URL. To look
  again at a page you already have, use `take_snapshot` or `evaluate_script` with its page id; to go somewhere else
  in the same page, use `navigate_page`. A reused profile session doesn't prompt again.
- Chain steps in one Bash call when the next step doesn't depend on reading the last one.
- Don't stop to ask about things `cdt open` already handles (mode fallback, waiting on checks). Report them after.
- Stop for the user only when a person is truly required: a verification check that didn't clear, a login, 2FA,
  or an action the profile rules say to confirm.

- Shell state doesn't carry between Bash calls, so pass `--sessionId=<id>` on every `chrome-devtools` call.
- Each mode has a fixed id (`c0de-5b01` headless, `c0de-5b02` headful, `c0de-9f01` profile), so the modes can run
  side by side. `cdt start` reuses a session that is already running; `--restart` replaces it and loses its pages.
- `cdt start --new` gives a sandbox session its own id and browser. Use it when another Claude session may be using
  the shared one. Ids must be hex digits and dashes.
- Stop sandbox sessions when the task is done; they also stop themselves after 30 minutes idle.
- Leave a profile session attached when the task is done, unless the user asks you to detach. It idles out after
  4 hours, and keeping it means the user clicks Allow once, not once per task. Do close the tabs you opened.
- `cdt status` shows the three standard sessions.

## Tools you'll use most

Page ids come from `list_pages` / `new_page`; element uids come from `take_snapshot` and change after navigation, so
snapshot again before acting on a new page.

| Task | Command |
| --- | --- |
| Open / list / close pages | `new_page <url>`, `list_pages`, `close_page <pageId>`, `select_page <pageId> [--bringToFront]` |
| Navigate | `navigate_page <pageId> --url <url>`, or `--type back\|forward\|reload` |
| Read the page | `take_snapshot <pageId>` (add `--filePath` for big pages, `--verbose` for the full tree) |
| Act | `click <pageId> <uid>`, `fill <pageId> <uid> <value>`, `type_text <pageId> <text> [--submitKey Enter]`, `press_key <pageId> <key>`, `hover`, `drag`, `upload_file <pageId> <uid> <paths..>` |
| Run JavaScript | `evaluate_script "() => document.title" --pageId <pageId>` (async functions are awaited; return JSON-serializable values) |
| Screenshot | `take_screenshot <pageId> --filePath <path> [--fullPage] [--uid <uid>] [--format jpeg]` |
| Console / network | `list_console_messages <pageId>`, `list_network_requests <pageId> [--resourceTypes ..]`, `get_network_request <pageId>` |
| Dialogs | `handle_dialog <pageId> accept\|dismiss` |
| Emulation | `emulate <pageId> ...`, `resize_page <pageId> <w> <h>` |
| Performance | `performance_start_trace <pageId>`, `performance_stop_trace <pageId>`, `lighthouse_audit <pageId>` |

Notes:

- Prefer `take_snapshot` to a screenshot for reading and for finding what to click. Screenshot when the look matters.
- There is no `wait_for` tool in this version. Wait with `evaluate_script` and an async function that polls for the
  condition, then snapshot.
- A call waits up to 180 s by default. Set `--rpc-timeout 30s` (units s, m or h) on calls that might hang.
- Add `--output-format json` when you'll parse the result.
- Save screenshots and snapshots to the session scratchpad unless the user names a place.

## Bot verification pages

Signs: title "Just a moment...", "Performing security verification", "Verify you are human", a CAPTCHA.

`cdt open` handles these by itself, unless the user has said to pause on them (then pass `--no-wait-human` and
report the block):

1. **Waits** up to 30 s. Many checks finish by themselves.
2. **Retries once in sandbox headful** and waits again. Checks that stall in headless often pass by themselves in
   a visible window. Measured 2026-12-28 on a Cloudflare-protected news site: headless stalled on a "Verify you are
   human" checkbox for 30 s; headful passed in under 5 s with no interaction. When this works, the site gets a
   `sandbox-headful` override in `config.json`, and later `cdt open` calls for it go straight to a visible window.
3. **Brings the user in** if a checkbox, puzzle or CAPTCHA is still showing: it brings the window forward, sends a
   macOS notification, and waits up to 300 s (`--timeout`) for the check to clear, then carries on. The user's part
   is the one click; they don't need to come back and say they're done. Say in your reply that you're waiting on
   them, in case they missed the notification.

Exit status 3 with `blocked=verification` means the check is still up. Then offer profile mode or another source
for the same information. For a page that turns into a check after it was opened (mid-task), run
`cdt wait-human --session <id> --page <n>`: same notify-and-wait, for headful and profile sessions.

Never click a "verify you are human" control, solve a CAPTCHA, or change the browser to hide that it is automated
(user agent, stealth flags or scripts, removing automation markers). Those checks ask whether a person is present,
and only the user can truthfully answer. Waiting and using a normal visible browser don't answer for them.

Load one page at a time while a check is in play, and don't reload in a loop: repeated hits are what get an address
blocked. If the site still refuses after step 3, stop and say so.

## Handing a step to the user (headful and profile)

1. Get the page to the point where they take over, and bring it forward: `select_page <pageId> --bringToFront`.
2. Tell them exactly what to do and what to say when they're done. Then stop and wait; don't poll the page.
3. When they're back, `list_pages` and `take_snapshot` again before doing anything. Their actions may have opened or
   closed pages, and old uids are stale.

## Profile mode rules

Profile mode acts as the user, in the browser they are using right now.

- `cdt start --profile` needs Cra running with remote debugging on (`chrome://inspect/#remote-debugging`). Cra then
  asks the user to Allow the connection; `cdt` waits up to 90 s for that. Tell the user to expect the prompt.
- `list_pages` shows every tab they have open. Don't read, navigate, reload or close tabs you didn't open. Do your
  work in a tab from `new_page`, and close that tab when you finish.
- Don't repeat their tab titles or URLs back unless it's needed for the task.
- Confirm before anything outward-facing or hard to undo: sending, posting, buying, deleting, changing settings.
- `cdt stop` only detaches. Cra and its tabs stay as they are.
- `--profile <name>` checks that the profile exists, but an attached session sees the pages of every open profile.
  It can't confine itself to one. Cra currently has only `Default`.
- Remote debugging stays on in Cra until the user turns it off. Mention that if they ask about cleanup.

## Why Cra is profile-only

Measured 2026-12-28. Recheck before changing `config.json`.

- **The CLI can't launch Cra.** The CLI starts browsers over a DevTools pipe on file descriptors 3 and 4. Cra uses
  those descriptors for its own internal link to Chromium and takes them over at launch (its log says "devtools
  pipe: descriptors 3 and 4 ... taken over"), so the CLI's connection closes at once ("Target closed").
- **A second Cra can be driven over a port**, by launching it yourself with `--user-data-dir=<temp>
  --remote-debugging-port=0` and attaching with `--wsEndpoint`. Snapshot, script and click work, but the page
  renders at about 2 frames a second and every screenshot call hangs until timeout. The cause wasn't found; it is
  not window occlusion. The main Cra doesn't have this problem (62 fps, screenshots under a second).
- So sandbox modes use Chrome, where the CLI handles launch, temp profile and cleanup itself.
- Attaching to the main Cra uses `--autoConnect --userDataDir=<Cra's data dir>`. Plain `--autoConnect` looks in
  Google Chrome's data dir and won't find Cra.

## Troubleshooting

Run `cdt doctor` first; the full playbooks are in `SETUP.md`.

| Symptom | Quick fix | Playbook |
| --- | --- | --- |
| `remote debugging is off in Cra` | In Cra, open `chrome://inspect/#remote-debugging` and turn it on. | P7 |
| `Cra is not running` | Open Cra. Profile mode never launches it. | P6 |
| `could not attach` after 90 s | The Allow prompt was missed or refused. Run `cdt start --profile` again. | P10 |
| "Just a moment..." or "Verify you are human" | Load the page with `cdt open`; mid-task use `cdt wait-human`. See "Bot verification pages". | |
| A site always needs a visible window | `cdt site set <domain> --mode sandbox-headful` (`cdt open` does this when its fallback works). | |
| A site always needs the user's login | With the user's say-so: `cdt site set <domain> --mode profile`. | |
| `already has N page(s) open on <site>` | Reuse a page with `navigate_page` or close one. Raise the limit with `cdt site set <domain> --pages N` only if the user wants that. | |
| Rate-limit page, 429, or a site slowing down | Stop, wait, double the interval: see "Site overrides and pacing". | |
| A tool call hangs | Rerun with `--rpc-timeout 30s`. If the session is wedged, `cdt start ... --restart`. | P8 |
| `Target closed` right after start | The browser died at launch. Check `--browser`; only Chrome can be sandboxed. | P8, P4 |
| Stray browsers or daemons | `cdt stop --all`, then `cdt status`. Stop only sessions you started. | P9 |
| CLI missing or changed | `npm i -g chrome-devtools-mcp@latest`, then reread `chrome-devtools --help`. | P1 |
| Config errors after a hand edit | `jq . config.json`, then `cdt doctor`. | P2, P3 |
