# Session summary — 2026-12-28

## Stage 1 batch 2 merged; public-repo rule reworded — COMPLETED (#356)

- The owner decided that code, tests and comments for a file all three repositories share may come here from the other two. CLAUDE.md ("Shared-file guard") now says so, and says what still may not: a path only another repository has, a hostname, IP address, server path or registry detail, a person's name or data, or an account of something that happened in another app.
- #356 (test convergence, 9 files changed here, 12 in the family) merged with that rewording. The same bytes merged in the other two repositories the same day.
- Before the merge an independent check ran the hand-added `user-menu.test.tsx` case ("refreshes before the server action when no onClose is supplied") against 19 single-edit mutants of `user-menu.tsx`: four are caught by that case alone. The file passed 25 of 25 runs and 30 of 30 shuffled orders. The same check scanned everything the branch added under the new wording and found nothing it forbids.
- The manifest for batch 1 (#355) merged first: 173 listed.

## Shared-file manifest regenerated after batch 2 — PR OPEN, not merged

Branch `chore/shared-manifest-batch2`. With batch 2 on all three `main` branches, `node scripts/shared-manifest.mjs --compare` reported no drift, and `--write` moved the 12 test files of the family from `pending` to `files`: 185 listed, 22 exempt entries, 52 pending entries. `--check` passes on the 185. Only `shared-manifest.json` and these notes change. The same manifest bytes go to the other two repositories next.

### Follow-ups

- Two mutants of `user-menu.tsx` pass every case (`handleSignOut` not awaited; its errors swallowed). The gap is older than batch 2; it joins the follow-up test gaps.
- Next families: tooling, then authorization, services and shell, auth and proxy.
