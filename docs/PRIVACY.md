# Privacy

Cairn watches your work to help you. That's exactly why we have to be careful about what it sees, what it remembers, and what leaves your machine.

This document is the contract. The UI commits to these statements; the implementation must back them.

## The four guarantees (visible in the app)

1. **Everything is stored locally** in a SQLite database under `~/.cairn/` (or platform equivalent). Nothing is uploaded.
2. **No accounts. No telemetry. No background phone-home.** No analytics, no crash reporting, no "anonymous usage stats". Period.
3. **Window titles are read locally and never leave the device.** They're evaluated against rules in memory and discarded.
4. **Source on GitHub, Apache 2.0 licensed.** Anyone can audit.

The first three sentences appear verbatim in the **Data tab → Storage** section, beside the storage controls they describe; the fourth (source / licence) appears in **Settings**. If you change behavior, change the sentence too.

## What is stored

| Stored                                                                                              | Reason                                                                                          |
| --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Time entries (start, end, project, tags, description, source)                                       | The app's purpose                                                                               |
| Projects and tags the user has created                                                              | The app's purpose                                                                               |
| Rules (conditions, actions)                                                                         | User configuration                                                                              |
| Exclusion list                                                                                      | User configuration                                                                              |
| Calendar event titles for entries created by the calendar rule                                      | The user explicitly wanted this rule                                                            |
| Calendar source list: label, redacted URL or file path, poll interval                               | So Cairn knows what to fetch                                                                    |
| Idle periods (timestamps only)                                                                      | To compute idle prompts and reports                                                             |
| Suggestion feedback log: outcome, rule, project + matched signal values                             | Learn repeated patterns into rules; trust/quality analytics ([§](#suggestion-feedback-log-191)) |
| **Only if you turn it on:** activity log — app name + a redacted window-title fragment + timestamps | Opt-in "review your day" (off by default; [§](#activity-log-190))                               |

## What is **not** stored

- Window titles (used in matching, discarded — _unless_ you opt into the [activity log](#activity-log-190), which keeps a redacted fragment)
- Browser URLs / tab titles (used in matching, discarded)
- File paths (used in matching, discarded)
- Frontmost app name as a _log_ (only the project decided by the rule is logged — _unless_ you opt into the [activity log](#activity-log-190))
- IP address, hostname, user account, machine ID, OS version — none of it. No reason to collect it.

Two exceptions, both local-only and on by your choice: when a rule fires and you
**act on the suggestion**, the matched signal values are kept in the
[suggestion feedback log](#suggestion-feedback-log-191); and when you turn on the
opt-in [activity log](#activity-log-190), the foreground app name and a redacted
window-title fragment are recorded. Nothing else, and nothing leaves the device.

## Exclusion list

Applies **at the collector**, before any rule or matcher runs.

- Apps (e.g. `1Password`, `Messages`, `Signal`) — frontmost detection returns `None`.
- Domains (e.g. `*.bank.com`, `mail.protonmail.com`) — browser extension never pushes a signal for these tabs.
- Window-title patterns (e.g. `*— Private`) — regex match drops the signal.
- Browser private/incognito windows — dropped unconditionally if the toggle is on (default).
- Lock screen and screensaver processes (`loginwindow`, `ScreenSaverEngine`, `LockApp.exe`) — excluded on every install, with no rule to add or remove (#346). A locked screen is not activity.

While an exclusion is active, Cairn behaves as if the user has no foreground app at all. No rule can fire. The current timer keeps running unchanged.

## Debug "Capture raw signals"

Hidden in Settings → Advanced. Off by default, **sticky off** on every relaunch.

- Writes the raw `SignalSnapshot` stream to `~/.cairn/debug-signals.ndjson`.
- Big yellow warning text on enable.
- Disabling deletes the file.
- Used only for troubleshooting and reporting rule-detection bugs upstream. The user controls when it runs.

## Suggestion feedback log (#191)

When you act on a detection suggestion — **confirm**, **dismiss**, or **change…** — Cairn records the outcome in a small **local** log (the webview's `localStorage`, key `cairn:suggestion-feedback:v1`, capped at the most recent 400 events). It powers two features: proposing an explicit _learned_ rule once a pattern repeats, and the trust / suggestion-quality summaries in Today and Reports.

Each event keeps the rule id and name, the project, the outcome, and **the matched signal values that fired the suggestion** — one per matched signal kind (e.g. the git branch, IDE folder, calendar event title, or window/tab title a condition referenced). Apart from the opt-in [activity log](#activity-log-190), this is the only place those matched values are retained on disk; everywhere else they are read in memory and discarded.

Why this stays within the contract:

- **Local only.** It lives in `localStorage` on this machine and is never uploaded — the no-network guarantee is unchanged.
- **Exclusion-respecting.** The values come from the _redacted_ snapshot the rules engine already saw, so an excluded app, domain, or window-title pattern can never reach the log.
- **Only what a rule matched.** A signal value you never wrote a rule against is never recorded — only the specific values a matched condition referenced, and only when you acted on the resulting suggestion.
- **Clearable.** "Delete everything" wipes it with the rest of your data, and dismissing a learned-rule prompt drops that pattern.

## Activity log (#190)

An **opt-in** "review your day" log, hidden in Settings → Detection → **Save activity log**. **Off by default**, and a fresh install never records anything. When the user turns it on, Cairn keeps a compact span — `started_at`, `ended_at`, the foreground **app name**, a **redacted window-title fragment**, and the source — in the `activity_log` table of `cairn.sqlite`, so the day can be reviewed and dragged onto projects later. This is **not** the [debug capture](#debug-capture-raw-signals) (which dumps the full raw stream for troubleshooting) — it is user-facing, redacted, and retention-bounded.

Why this stays within the contract:

- **Off by default; "off" means gone.** The toggle persists, but disabling it **stops recording and purges every existing row immediately** — the same "the data must not exist when the feature is off" stance as the debug capture deleting its file.
- **Titles are redacted, never stored in full.** Only the window-title segment **before the first dash separator** (em-dash, en-dash, or hyphen — the set `signals::ide` parses) is kept; everything from the separator onward is dropped. A full multi-part title (file + project + app) is never written.
- **Exclusion-respecting.** The recorder reads the **same redacted snapshots the rules engine sees**, after the exclusion list has already run at the collector. An excluded app arrives as "no foreground" and produces **no row** — its name and title never reach the table. Incognito/private browser windows are likewise dropped upstream.
- **Idle time is cut out.** When the idle detector reports the user back (the same event that opens the idle prompt), the open span ends where the idle period began and a new one starts when they returned. A span that began inside the idle window is dropped. Nothing about the idle period itself is stored (#346).
- **Local only.** It is rows in the local SQLite file; nothing is uploaded — the no-network guarantee is unchanged.
- **Retention-bounded.** A retention window (default **7 days**, configurable; "until I delete" keeps everything) is purged on each launch. A **"Delete activity log"** control hard-deletes all rows on demand, and "Delete everything" wipes it with the rest of your data.
- **A minimum activity length** (Settings → Activity log; default and lowest value **5 minutes**) governs which spans are _offered for review_. Shorter foreground blips are still recorded and still counted in "Time by app", but they don't clutter the review list or the "Workday in Review" count until the user asks to see them — so lowering the floor reveals history rather than destroying it.
- **A visible indicator** shows while recording is active, so it is never running silently.
- **Excluded from the standard CSV export** (it is raw activity, not time entries). It has its own separate **"Export CSV"** action (Settings → Activity log, shown only while the log is on) that writes one row per span with columns `activity_id,started_at,ended_at,duration_minutes,app_name,title_hint,source` to a path the user picks via the system save dialog. `title_hint` is the same redacted fragment stored in the table — never the full title — so the export carries nothing the log itself doesn't.

## Calendar integration

Calendar is an **opt-in plugin**, not a core signal — it lives behind the [plugin boundary](/PLUGINS) because it is the one subsystem that touches the network (ICS fetch) and the OS keychain. Settings → Plugins lists it with explicit **Network** and **Secrets** capability badges, and a switch to turn it off; disabling it stops all fetching and clears its events from matching, persisting across launches. Core never links calendar on its always-on path.

Cairn ingests calendars by fetching ICS subscription URLs the user has explicitly added (or reading local `.ics` files). It does not use cloud calendar APIs, OAuth, or per-OS calendar databases. The same code path works on macOS, Windows, and Linux.

- **Read-only** by construction — only HTTP `GET` is ever issued. Cairn cannot modify the source calendar.
- **No analytics, no metadata.** Each request is a plain `GET` with `If-None-Match` / `If-Modified-Since` so that most polls return 304. No query strings, no cookies, no referrer.
- **Network destinations are user-supplied.** Cairn only contacts hosts whose URL the user pasted in Settings → Integrations → Calendar. There is no discovery, no central index, and no calendar provider sees anything other than a plain ICS download.
- **Subscription URLs are bearer credentials and are stored in the OS keychain** (macOS Keychain / Windows Credential Manager / Secret Service), never in `cairn.sqlite`. The DB only holds a redacted display string (`https://calendar.google.com/…`).
- **Encrypted-file fallback (documented downgrade).** When no OS keychain is reachable — most often a headless Linux box with no running Secret Service daemon — Cairn keeps the subscription URLs in an encrypted file (`calendar-secrets.enc`) in the app data dir instead. It is XChaCha20-Poly1305-encrypted with a key derived from a machine identifier and written owner-only (`0600` on Unix), so it is not portable to another machine and is integrity-checked against tampering. This is **weaker than the OS keychain**: a local attacker who can both read your files and run code as your user could recover the URLs. Cairn always prefers the OS keychain when it is available and logs a warning the first time it falls back.
- **Event titles, attendees, and descriptions live in memory only.** They are parsed, evaluated against rules, and dropped on the next refresh. Only the _resulting time entry_ (project + tag + description, after the user accepts a suggestion) is persisted — the same contract that already applies to window titles.
- **Attendee emails** are only persisted if the matching calendar rule has `tags_from_calendar: true`. The user can disable that per-rule.
- **Provider-side privacy still applies.** When the user pastes a Google secret-address URL, Google logs Cairn's polling fetches the same way it logs any other ICS subscriber. Cairn cannot prevent that — the user is the one giving the URL to Google. This is documented in the Add Calendar dialog.

## Browser integration

Browser is an **opt-in plugin**, like calendar — it lives behind the [plugin boundary](/PLUGINS). Unlike calendar it is **fully local**: it only _receives_ the active-tab domain over a per-user socket and makes **no** network calls and touches **no** keychain, so Settings → Plugins lists it with **no** capability badges and a switch to turn it off. Disabling it stops the socket listener and clears its events from matching, persisting across launches. **Nothing leaves the machine** — the plugin only receives, locally.

- Implemented via a tiny browser **extension** that pushes the active-tab URL/domain/title to a local Unix-domain socket (or named pipe on Windows). On macOS the socket lives inside the app's **App Group container** (`~/Library/Group Containers/ZA246B9H75.group.io.drmowinckels.cairn/ipc/sock`) so a sandboxed Safari extension can reach it without it ever leaving the machine (#250); on Linux it lives under the app data dir (`<data_dir>/ipc/sock`). The extension is open-source and ships separately; the Safari/Firefox/Chrome wrappers are tracked separately from the in-app receiver.
- The transport is **non-networked and per-user by construction.** On Unix the socket file is `0600` inside a `0700` owner-only directory (closing the bind-before-chmod race) and a Unix-domain socket has no network address, so no remote/TCP client can reach it. On Windows it is a named pipe with `reject_remote_clients(true)` (a per-user DACL is a tracked follow-up).
- **Untrusted input is bounded and validated.** Frames are size-capped, malformed/non-UTF-8 JSON is dropped without echoing the payload to logs, and no input can panic the listener.
- **Only the domain is kept in memory for matching.** The tab `path` and `title` are dropped at the collector boundary; **incognito/private** and **unfocused** pushes are dropped; and the user's exclusion list (apps/domains/title patterns) is applied **before** any event reaches the rules engine. URLs are never persisted — only the resulting time entry, after the user accepts a suggestion.
- **Never** scrape browser history databases or sqlite files. That breaks the trust model.

## Entracte integration (#48)

Cairn can keep the sister app [Entracte](https://github.com/drmowinckels/entracte)'s break schedule paused except while a Cairn timer is running. It is **off by default**. When on, Cairn sends `pause` / `resume` to Entracte over Entracte's own local IPC channel (a user-only Unix socket or named pipe, authenticated with Entracte's per-launch token), the same channel the `entracte` CLI uses. Nothing leaves the machine, no file is shared between the apps, and no Entracte data is read: the only thing Cairn learns is whether its request was accepted. If Entracte is not installed or not running, the request fails quietly and Cairn carries on. Turning the toggle off, or quitting Cairn, resumes Entracte so it is never left paused by an app that is gone.

## PM connectors

Connectors are **opt-in plugins** that read a task list from a project-management tool so time can be attributed to it (see [PM_CONNECTORS](/PM_CONNECTORS)). A networked connector authenticates with a token the user supplies.

- **Tokens live in the OS keychain only**, keyed by the connector's `secret` name (macOS Keychain / Windows Credential Manager / Secret Service) — never in `cairn.sqlite` and never in the manifest, which is data the user can share.
- **The token is write-only across the IPC boundary.** Settings → Connectors lets the user set, replace, or clear it; the value is typed into a masked field and sent once. It is never read back, echoed, returned, or written to a log. A keychain failure surfaces a fixed message naming only the operation, never the token or key.
- **The card shows whether a token is stored** (a "Needs token" / "Token saved" badge), so the user can see the credential state without the value ever leaving the backend.
- **An offline cache** stores the last successful read of each connector's project names, task labels, and task URLs in `cairn.sqlite` (the `connector_cache` table), so attribution still works when the remote is unreachable; the card marks such data as cached. This is metadata Cairn already received over an authorized read — no new data leaves the machine — and "Delete everything" wipes it with the rest of the user tables.
- Read-only v1: a connector only ever _reads_ its remote. Writing time back out is a separate, later, per-connector grant.

## Billing (Pro plugin)

Billing is an **opt-in feature plugin** (#109), off by default, and — unlike core — it is **networked**: it verifies Pro licenses directly with Lemon Squeezy (the same approach as the sister app Entracte). This is the one place the licensing boundary and the data boundary differ, so it's spelled out here. The plugin declares the **Network** capability (a badge in Extensions → Plugins), and the card shows a "Checking…" state while a licensing call is in flight.

- **What a licensing call carries — and doesn't.** Activating, re-checking, or removing a license sends only the **license key** and a per-device **instance id** to Lemon Squeezy's public license API. It never sends any tracked time data: your entries, projects, window titles, and signals never leave the machine. The device label sent is a fixed `"Cairn Desktop"`, not your hostname.
- **When it talks to the network.** On activation, on an explicit "Re-check", and once when the billing card is opened with a stored license. Reading the stored status (and everyday app use) makes **no** network call, so a dropped connection never locks out a paying user — the last-known state stands until the next successful check.
- **What's stored:** the license key, the Lemon Squeezy instance id, the last-known status, and display metadata (customer email, product, expiry) in `cairn.sqlite`'s `billing_license` table, plus rates and invoice data in billing-owned tables. "Delete everything" wipes it with the rest.
- **The license key is write-only across the IPC boundary** — status replies carry only the stored status and display metadata, never the key.
- **Money never enters core.** Rates, currency, and amounts exist only inside the plugin's own tables; core entries carry a plain billable yes/no flag.
- **Your clients' details stay local.** A client's optional address and tax/VAT id — needed for a legally valid invoice — live in core's `clients` table alongside the client name, and a copy is frozen onto each invoice when it is issued so a later edit can't rewrite an already-issued document. Neither is ever part of a licensing call or any other request: they leave the machine only in the invoice **you** export or print.

## Update checks

Cairn can check whether a newer version exists. This is the one outbound request core makes besides user-configured calendar fetches, and it is **off by default**.

- **Opt-in, visible.** Disabled until the user turns on Settings → Updates → "Check for updates". The toggle copy states exactly what the check does.
- **What it sends.** A single HTTPS `GET` of the public release manifest (`https://github.com/drmowinckels/cairn/releases/latest/download/latest.json`) — on launch and once every 24h while the app stays open. No telemetry, no UUID, no custom User-Agent, no query string.
- **What it does.** Compares the manifest version to the running version and, if newer, shows a dismissible banner in the popover footer linking to the release notes. Cairn never downloads or installs anything on its own.
- **Signed.** The manifest is verified against a bundled public key (`tauri-plugin-updater`), so a tampered manifest is rejected.
- **GitHub sees a request.** As with any GitHub download, GitHub logs the fetch (IP, timestamp). That is inherent to the user opting in; turning the toggle off stops all checks.

## Export, restore & delete

- **Export backup**: writes a consistent SQLite snapshot (`VACUUM INTO`) to any path the user picks via the system save dialog. The user can drop the resulting `.sqlite` file into iCloud Drive, Google Drive, Syncthing, or any other folder the OS is already syncing — Cairn never talks to those services itself.
- **Automatic backup**: opt-in. The user picks a destination folder (typically one the OS already syncs) and Cairn writes timestamped `VACUUM INTO` snapshots (`cairn-auto-<timestamp>.sqlite`) on a chosen cadence, retaining the most recent N. These are point-in-time **snapshots**, never the live WAL database, so a sync folder only ever sees whole, self-consistent files and the multi-writer SQLite-corruption hazard never arises. Off by default; the destination, cadence, and retention live in the local DB; **no network leaves the machine** — replication is entirely the OS sync client's job. "Back up now" forces a snapshot on demand.
- **Restore from file**: the user picks any `.sqlite` file with the system open dialog. Cairn stages it next to the live DB as `cairn.sqlite.pending` and swaps it in on next launch (the previous DB is preserved as `cairn.sqlite.bak`). Cancelling the pending restore deletes the staged file. There is no live pool swap, so a restore cannot corrupt an in-flight write.
- **Export CSV**: writes one row per entry with columns `entry_id,started_at,ended_at,duration_minutes,client,project,task,description,source`. `duration_minutes` is the rounded entry duration (open entries measure to now); `client`, `project`, and `task` are scalar names (empty when unset). There is no tag fan-out. Drops cleanly into pandas, dplyr, or any spreadsheet.
- **View what's stored**: reveals the data folder in Finder / Explorer / file manager via the OS — no extra info leaves the device.
- **Delete everything**: shows an OS confirmation dialog, then resets the install in place — no app exit. It first purges the calendar-URL bearer secrets from the OS keychain (while the `calendar_sources` rows can still be enumerated), then wipes every user table in the live database, re-seeds the default clients/projects for fresh-install parity, and re-arms onboarding (clearing the git discovery-roots override). The live `cairn.sqlite` file stays in place; only the staged restore (`.pending`), the rotation backup (`.bak`), and the debug raw-signals log are removed from disk. The frontend also clears the local [suggestion feedback log](#suggestion-feedback-log-191) from `localStorage`. The running tray and popover stay alive on the same DB pool.

A note on cloud-synced folders: backup and restore are explicitly snapshot operations, not live sync. Pointing Cairn's live database at a cloud folder is out of scope for v1 — see [docs/future/sync-relocate.md](future/sync-relocate.md) for the design we'd ship if we ever revisit it.

## What changes can break the contract

Any of these requires a CHANGELOG entry tagged `[privacy]` and explicit reaffirmation in the Settings privacy card:

- **Adding any outbound network request outside the set below.** Core itself makes exactly one, and only once the user asks for it: the [update check](#update-checks). Everything else that leaves this machine belongs to an **opt-in plugin**, is off until the user enables it, and is scoped to what the user configured:
  - [Calendar](#calendar-integration) — ICS fetches, limited to feed URLs the user added.
  - [PM connectors](#pm-connectors) — read-only requests to the remote tracker the user connected.
  - [Billing (Pro)](#billing-pro-plugin) — license verification with Lemon Squeezy, carrying only the license key and a per-device instance id.

  No tracked data — entries, projects, window titles, signals — is part of any of these. A request from anywhere else, in core or in a plugin, breaks this contract, and a new plugin must declare its egress in this document before it ships.
- Persisting any field marked "not stored" above. Two deliberate, documented, local-only exceptions exist: the always-on [suggestion feedback log](#suggestion-feedback-log-191) (#191), and the **opt-in, off-by-default** [activity log](#activity-log-190) (#190) — both confined to this machine, both clearable, and the activity log purged the moment it is turned off. Any further such persistence needs the same `[privacy]` reaffirmation.
- Adding any third-party SDK (analytics, crash reporting, anything).
- Changing the exclusion list behavior so an excluded signal _is_ observed in any capacity.

When in doubt: don't.
