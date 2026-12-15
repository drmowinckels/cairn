# Rollback Runbook

Cairn ships binaries, and every user's data lives only on their own machine. Reversibility
depends on how far a change has travelled and on whether it rewrote the SQLite store.

## Stage 1 — merged to main, not tagged

Cheapest. Revert the commit, push.

```sh
git revert <sha> && git push
```

Nobody has the binary. Nothing else to do.

## Stage 2 — tagged, draft release built, not published

The `v*` tag ran `.github/workflows/release.yml` and the bundles sit on a **draft** GitHub
Release. Nobody can install them.

1. Revert on main and push.
2. Delete the draft release and the tag: `gh release delete <tag> --yes && git push --delete
origin <tag>`.
3. Re-tag when main is right. Tags are not reused with different content.

This is why releases are drafted first. **Let a T2 change sit on main before tagging.**

## Stage 3 — release published

Users have installed it, the Scoop bucket manifest has been bumped, and the in-app update check
(`releases/latest`) offers it. There is no unpublish for a binary already on someone's disk.

Options, in order of preference:

1. **Patch forward.** Fix, bump the patch version, tag, publish. The update check and Scoop
   pick it up. Say in the CHANGELOG that it fixes a regression in the previous version.
2. **Mark the release as a pre-release** so GitHub's `latest` stops pointing at it; the update
   check and the Scoop bump both read `latest`. Leave the assets; some users need them to
   diagnose.
3. **Never** force-push a tag or replace assets under an existing version. Checksums are
   published and the Scoop manifest pins them.

## Migrations

A published migration has run on users' databases, so reverting the code does not revert the
data. sqlx refuses to start against a database whose migration history it does not recognise,
so a rollback build that lacks the migration is a launch crash (SIGABRT, "missing in
resolved"), not a quiet downgrade.

- Additive migrations (new table, nullable column): the patch-forward build keeps the migration
  and stops reading the column. Nothing to roll back.
- Rewriting or dropping migrations: the patch-forward build ships a new migration that
  restores the old shape from whatever survived. Nothing snapshots the database before a
  migration runs. Users who enabled automatic backups have a recent `VACUUM INTO` snapshot in
  their sync folder; everyone else has only what the migration left. The release notes must
  say which rows cannot be recovered, and the import path in Settings is the way back.

## After any rollback

Write the case into the review eval corpus (`review-eval`, `.review/cases/`). Every incident is
a test the reviewers should have passed, and the point of recording it is that they pass it
next time.
