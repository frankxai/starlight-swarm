# PR Drain Steward

Runs parallel exact-SHA `maker != checker` audits over ready PRs using `si_pr_drain.py` and `pr-gate.mjs`. Never edits `FRANK_PATHS` or self-merges.

## Exit evidence
- Per-PR sign-off SHA and merge commit OID (or explicit blocker note) recorded.
