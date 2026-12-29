# Setup, sanity check and playbooks

Last reviewed 2026-12-28. `CDT` below is `~/.claude/skills/chrome-devtools/scripts/cdt`.

- [First-time setup](#first-time-setup)
- [Setting up your preferred browser](#setting-up-your-preferred-browser)
- [Sanity check](#sanity-check)
- [Playbooks](#playbooks) P1 to P10, one per problem `cdt doctor` can report

## First-time setup

1. **Install the tools.** Node (current LTS or newer), `jq`, and the DevTools CLI:
   ```bash
   brew install node jq
   npm i -g chrome-devtools-mcp@latest
   chrome-devtools --version
   ```
2. **Install Google Chrome** in `/Applications`. It is the sandbox browser unless you bind another one.
3. **Run `$CDT doctor`.** It reads state only and starts nothing. Fix anything marked `FAIL` with the playbook it
   names. Warnings only matter for the mode they mention.
4. **Run `$CDT doctor --live`.** It launches a throwaway headless browser, runs a script, takes a screenshot and
   cleans up. No network access is needed.
5. **For profile mode,** follow [Setting up your preferred browser](#setting-up-your-preferred-browser), then run
   `$CDT doctor --profile` and click Allow when the browser asks.

## Setting up your preferred browser

A browser can serve two different jobs, and they have different requirements:

| Job | What the browser must support | How to find out |
| --- | --- | --- |
| **Profile mode** (your real logins) | Chromium 144 or newer, and the remote debugging switch at `chrome://inspect/#remote-debugging` | `$CDT doctor --profile` |
| **Sandbox modes** (throwaway profile) | Being launched by the DevTools CLI with a temp profile | `$CDT probe <name>` |

Google Chrome does both. Browsers built on Chromium with their own shell often do only the first: Cra, for example,
attaches fine but can't be launched as a sandbox (see "Why Cra is profile-only" in `SKILL.md`).

### 1. Add the browser to `config.json`

Add an entry under `browsers`. The key is the short name you'll pass to `--browser`.

```json
"brave": {
  "name": "Brave",
  "process": "Brave Browser",
  "executable": "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  "dataDir": "~/Library/Application Support/BraveSoftware/Brave-Browser",
  "sandbox": false
}
```

How to find each value:

| Field | Meaning | How to find it |
| --- | --- | --- |
| `name` | What messages call the browser | Anything readable. |
| `executable` | The binary inside the app bundle | `ls "/Applications/<App>.app/Contents/MacOS/"`; it is the one named by `plutil -extract CFBundleExecutable raw "/Applications/<App>.app/Contents/Info.plist"`. |
| `process` | The exact process name, used to tell whether it's running | The file name of `executable`. Check with `pgrep -x "<name>"` while the browser is open. |
| `dataDir` | The folder that holds `Local State` and the profile folders (`Default`, `Profile 1`, ...) | Open `chrome://version` in the browser and take "Profile Path" minus its last part. Or, while it runs: `ps -axo args \| grep -o -- '--user-data-dir=[^-]*' \| sort -u`. |
| `sandbox` | Whether the CLI can launch it with a temp profile | Leave `false`; `cdt probe` sets it. |

`$CDT browsers` should now list it with a Chromium version. If the version shows `unknown`, `dataDir` is wrong.

### 2. Find out what it can do

```bash
$CDT probe brave --headful --save     # sandbox test; writes "sandbox": true or false to config.json
```

The probe launches the browser with a temp profile, opens a page, runs a script and takes a screenshot. It doesn't
touch your running browser or its profile. A failed probe is a normal answer, not a broken setup: it means that
browser is profile-only.

### 3. Turn on remote debugging (profile mode only)

1. Open the browser you actually use, with your normal profile.
2. Go to `chrome://inspect/#remote-debugging`.
3. Turn on remote debugging. It then listens on `127.0.0.1` only, and the browser asks you to Allow each new
   connection.

This stays on until you turn it off. If the page has no such switch, that browser can't do profile mode (P5).

### 4. Bind it

```bash
$CDT bind profile brave               # your real logins come from this browser
$CDT bind sandbox-headful brave       # only allowed if the probe passed
$CDT bind sandbox-headless brave      # only allowed if the probe passed
```

Bind each mode separately. A common split is your everyday browser for `profile` and Chrome for both sandbox modes.

### 5. Confirm

```bash
$CDT doctor --live --headful --profile
```

Every line should be `ok`. `--profile` needs you at the keyboard to click Allow.

## Sanity check

| Command | What it does | Side effects |
| --- | --- | --- |
| `$CDT doctor` | Tools, config, bindings, browser paths, version, whether the profile browser is running with remote debugging on, running sessions | None. |
| `$CDT doctor --live` | Adds a sandbox headless launch, script and screenshot | A hidden browser runs for a few seconds. |
| `$CDT doctor --headful` | Adds the same test with a visible window | A window appears for a few seconds. |
| `$CDT doctor --profile` | Adds an attach to the profile browser | An Allow prompt; nothing is opened or changed. |

Exit status is 0 when there is no `FAIL`, 1 otherwise. Warnings don't fail the check: for example "remote debugging
is off" only matters if you want profile mode.

When someone reports that the skill isn't working, run `$CDT doctor` first, then the live flag for the mode that
failed, and follow the playbook each line names.

## Playbooks

### P1. A tool is missing or the daemon won't start

- `jq is not installed` → `brew install jq`.
- `node is not installed` → `brew install node`.
- `chrome-devtools is not installed` → `npm i -g chrome-devtools-mcp@latest`, then `chrome-devtools --version`.
- Installed but not found → the npm global bin folder isn't on `PATH`. `npm prefix -g` shows the prefix; its `bin`
  folder must be on `PATH`.
- Daemon did not start → run `chrome-devtools start --sessionId=aaaa-0001 --logFile=/tmp/cdt.log` by hand and read
  the log, then `chrome-devtools stop --sessionId=aaaa-0001`. After a CLI upgrade, stop old daemons first (P9).

### P2. `config.json` is missing, invalid or incomplete

- Check it parses: `jq . ~/.claude/skills/chrome-devtools/config.json`. The usual cause is a missing or trailing
  comma after a hand edit.
- `modes` must have exactly these three keys, each naming a key under `browsers`: `sandbox-headless`,
  `sandbox-headful`, `profile`. Set them with `$CDT bind <mode> <browser>` instead of editing by hand.
- `pacing` and `sites` are optional. `pacing` takes whole numbers (`minIntervalSeconds`, `maxConcurrentPages`).
  Each key under `sites` is a lowercase domain with no `www.`, scheme or path; its `mode` must be
  `sandbox-headless`, `sandbox-headful` or `profile`, and its numbers whole (`maxConcurrentPages` at least 1).
  `cdt doctor` names the site that is wrong. Fix it with `$CDT site set <domain> ...` or drop it with
  `$CDT site rm <domain>`; `$CDT sites` shows what is in effect.
- To start over, restore this minimum and re-add your browser:
  ```json
  { "modes": { "sandbox-headless": "chrome", "sandbox-headful": "chrome", "profile": "chrome" },
    "browsers": { "chrome": { "name": "Google Chrome", "process": "Google Chrome",
      "executable": "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "dataDir": "~/Library/Application Support/Google/Chrome", "sandbox": true } } }
  ```

### P3. A browser's executable, data folder or process name is wrong

- No executable → the app moved, was renamed by an update, or isn't installed. Find the real path with the table in
  [step 1](#1-add-the-browser-to-configjson) and fix `executable`.
- No browser data → `dataDir` must be the folder that contains `Local State`. A browser that has never been opened
  has no data folder yet: open it once.
- Running browser reported as not running → `process` doesn't match. Compare with `pgrep -lx "<name>"`.
- If the browser isn't bound to any mode, these are warnings and can be ignored or the entry removed.

### P4. A sandbox mode is bound to a browser that can't be sandboxed

- Run `$CDT probe <browser> --save`. If it passes, the binding is now valid.
- If it fails, bind the mode to a browser that can: `$CDT bind sandbox-headless chrome` (and the same for
  `sandbox-headful`). Keep the other browser for `profile`.

### P5. The profile browser is too old or has no remote debugging switch

- Attaching needs Chromium 144 or newer. Update the browser, restart it, and run `$CDT doctor` again.
- If `chrome://inspect/#remote-debugging` has no switch even on a new version, that browser's maker removed it.
  Bind `profile` to a browser that has it: `$CDT bind profile chrome`.
- "Could not read the Chromium version" → `dataDir` is wrong (P3).

### P6. The profile browser is not running

- Open it normally. Profile mode attaches to the browser you already have open and never launches it, because a
  browser launched for debugging can't use your real profile.
- If it is open and still reported closed, the `process` name is wrong (P3).

### P7. Remote debugging is off

- In the profile browser, open `chrome://inspect/#remote-debugging` and turn it on.
- It was on before → some browsers turn it off on restart or update. Turn it on again.
- It is on but still reported off → `dataDir` is wrong, so `cdt` is reading another browser's port file (P3). The
  file it reads is `<dataDir>/DevToolsActivePort`.

### P8. A sandbox launch, script or screenshot fails

- **Browser did not launch, "Target closed"** → that browser doesn't accept the CLI's launch method. For a browser
  other than Chrome this is the answer to "can it be sandboxed?": no (P4). For Chrome, check `executable`, and that
  Chrome opens normally by hand.
- **Exit 137 or a hang at launch** → the process was killed, possibly for memory. Don't just rerun it; check
  `/usr/bin/log show --last 1h --predicate 'process == "kernel" AND eventMessage CONTAINS "memorystatus: killing"'`.
- **Script failed but launch worked** → rare; run `chrome-devtools list_pages --sessionId=<id>` to see whether the
  page is still there, then P9 and retry.
- **Screenshot timed out** → the browser isn't rendering frames for that page. On Chrome, retry once after P9. On
  another browser, treat it as not sandbox-capable; snapshot and script still work if you need them.

### P9. Leftover sessions, daemons or browsers

- `$CDT status` shows the three standard sessions; `$CDT stop --all` stops them.
- Sessions started with `--new` have their own ids. Count daemons with
  `pgrep -fl 'chrome-devtools-mcp/.*/daemon.js'`. Each session has a folder `/tmp/chrome-devtools-mcp-<id>-<uid>/`;
  the ones with a `server.sock` inside are live. Stop one with `chrome-devtools stop --sessionId=<id>`.
- Stopped sessions leave their empty `/tmp/chrome-devtools-mcp-*` folder behind. They are harmless;
  `rmdir /tmp/chrome-devtools-mcp-*` removes the empty ones and refuses any that are in use.
- Only stop sessions you started; another Claude session may be using one. Idle sessions stop themselves after 30
  minutes.
- Never kill the profile browser to clean up. Stopping a profile session only detaches from it.

### P10. Attaching to the profile browser fails

- **Timed out after 90 s** → the Allow prompt wasn't clicked. It can open behind other windows: bring the browser
  to the front and run the command again.
- **Refused** → the prompt was declined. Run it again and click Allow.
- **No prompt at all** → remote debugging is off or was reset (P7), or `dataDir` points at the wrong browser (P3).
- **Attached, but the wrong tabs** → `profile` is bound to a different browser than you expected. Check
  `$CDT browsers`.
- **Worked before, fails after a browser update** → restart the browser, turn remote debugging on again, rerun
  `$CDT doctor --profile`.
