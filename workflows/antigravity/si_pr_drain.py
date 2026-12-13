"""si_pr_drain.py — Parallel exact-SHA cross-harness PR auditor (maker != checker)."""

import json

AUDIT_SCHEMA = {
    "type": "object",
    "properties": {
        "pr": {"type": "string"},
        "head_sha": {"type": "string"},
        "author_harness": {"type": "string"},
        "skipped_self": {"type": "boolean"},
        "frank_paths_touched": {"type": "boolean"},
        "verdict": {"type": "string", "enum": ["pass", "block", "skip"]},
        "findings": {"type": "array", "items": {"type": "string"}},
        "suggested_command": {"type": "string"},
    },
    "required": [
        "pr",
        "head_sha",
        "author_harness",
        "skipped_self",
        "frank_paths_touched",
        "verdict",
        "findings",
        "suggested_command",
    ],
}

prs = list(args.get("prs", []))
reviewer_harness = str(args.get("reviewer_harness", "antigravity")).strip() or "antigravity"

if not prs:
    log("No PRs provided in args['prs']; exiting cleanly.")
    print(json.dumps({"audited": [], "note": "Pass args={'prs': ['owner/repo#123']}"}))
else:
    phase("Audit")

    def audit_one(pr_ref):
        prompt = (
            f"Perform an exact-SHA read-only review of {pr_ref} as reviewer harness '{reviewer_harness}'.\n"
            "Rules:\n"
            "1. Inspect PR metadata via `gh pr view <num> --repo <owner/repo> --json headRefName,headRefOid,isDraft,mergeStateStatus,files,statusCheckRollup`.\n"
            f"2. If headRefName starts with 'agent/{reviewer_harness}/', set skipped_self=true and verdict='skip'.\n"
            "3. Check if any changed file is a FRANK_PATHS surface (.github/workflows/*, package.json, lockfiles, auth, billing/checkout/pricing, DNS, legal).\n"
            "4. Read the PR diff (`gh pr diff`) and changed source files at headRefOid.\n"
            "5. Return strict JSON. Never run pr-gate signoff or merge inside this read-only audit; emit the exact recommended `node C:/Users/frank/starlight/tools/pr-gate.mjs` command in suggested_command."
        )
        return agent(
            prompt=prompt,
            schema=AUDIT_SCHEMA,
            role=f"Audit {pr_ref}",
            model="flash",
            workspace="inherit",
        )

    results = await parallel(prs, audit_one)

    phase("Summary")
    summary = {
        "reviewer_harness": reviewer_harness,
        "total": len(results),
        "pass": sum(1 for r in results if r["verdict"] == "pass"),
        "block": sum(1 for r in results if r["verdict"] == "block"),
        "skip": sum(1 for r in results if r["verdict"] == "skip"),
        "frank_paths": sum(1 for r in results if r["frank_paths_touched"]),
        "results": results,
    }
    log(
        f"PR drain audit complete: total={summary['total']} "
        f"pass={summary['pass']} block={summary['block']} skip={summary['skip']}"
    )
    print(json.dumps(summary, indent=2))
