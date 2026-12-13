## Summary

<!-- What changed and why. Link the issue: Closes #N -->

## Testing

<!-- Only what CI does not already prove: manual checks in the running app, a migration run
     against a copy of real data, a platform you built on by hand, snapshot acceptance
     rationale. Do not restate fmt/clippy/lint/test/coverage — CI shows that. If CI covers it
     entirely, write "Covered by CI." -->

## Risk

<!-- Tier and why. See .github/RISK_TIERS.md -->

- [ ] **T0** — docs, tests, internal refactor with no behaviour change, dev-dependency bumps
- [ ] **T1** — new behaviour, additive, IPC contract moved on both sides, additive migration
- [ ] **T2** — privacy contract, data-rewriting migration, money, export/backup format,
      signal collectors, updater, `tauri.conf.json`, release, or CI gates

- [ ] If signal/storage/network behaviour changed: `docs/PRIVACY.md` reviewed and CHANGELOG
      `[privacy]` entry added
- [ ] If UI changed: `design/` prototype also updated, or the divergence is explained above

## How to revert

<!-- The specific one-step path for this change. See .github/ROLLBACK.md. For a migration,
     say what happens to data already migrated. -->
