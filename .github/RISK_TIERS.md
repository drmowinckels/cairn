# Risk Tiers

Risk is a property of the diff, not of how confident the author feels. Classify by what the
change touches, then apply the matching gate. Every PR states its tier in the Risk section.

## T0 — merge on green CI

Documentation, comments, tests only, typo fixes, internal refactors with no behaviour change,
dev-dependency bumps, `docs/` site prose, design prototype updates.

**Gate:** CI green. One correctness reviewer plus a `ponytail-review` pass.

## T1 — green CI plus a deliberate read

New UI or a new setting with a safe default, a new `#[tauri::command]` with both sides of the
IPC contract in the same PR, internal logic changes, additive migrations (new table or nullable
column), runtime-dependency bumps within semver, CI workflow edits that do not remove a check.

**Gate:** CI green, full `pre-merge-review` fan-out (including `ponytail-review`), and you read
the diff yourself once with the PR description closed. If you cannot say what it does from the
diff alone, it needs better naming or a comment before it merges.

## T2 — green CI, deliberate read, and a soak

Anything in the privacy contract: a new outbound request, new persistence, a change to the
exclusion list, idle handling or the suggestion flow. Migrations that rewrite, drop or
backfill data. Money representation or rounding. Export/import/backup formats. Signal
collectors. The update check. `tauri.conf.json` or capabilities. Release commits, version bumps
and `rust-toolchain.toml`. Removing or weakening a CI check.

**Gate:** everything in T1, plus:

- `[privacy]` CHANGELOG entry and `docs/PRIVACY.md` updated when the contract moves
- A migration that rewrites or drops data says in the PR how a user gets it back; nothing
  snapshots the database before migrations run, and automatic backups are opt-in
- Merged to main and run from a local `cargo tauri build` on your own data for at least a
  day before it is tagged. The draft release is the staged rollout; publishing it is the
  irreversible step
- A written revert path in the PR

## Always T2 regardless of size

`src-tauri/migrations/`, `src-tauri/src/signals/`, `src-tauri/src/rules/`,
`src-tauri/src/plugins/`, `src-tauri/src/export.rs`, `backup.rs`, `auto_backup.rs`,
`update.rs`, `src-tauri/tauri.conf.json`, `src-tauri/capabilities/`, `.github/workflows/`,
`docs/PRIVACY.md`, `rust-toolchain.toml`.

## Solo-maintainer note

With no second human, the T1/T2 "deliberate read" is the only human layer there is. Protect
it: it is worth more than another agent pass. Read the diff cold, not immediately after writing
it; a different day, or at minimum after the agents have reported, so you are reading code
rather than remembering intentions.
