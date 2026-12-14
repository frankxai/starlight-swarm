"""si_pipeline_audit.py — Parallel readiness audit across the 6 Starlight production pipelines."""

import json
from pathlib import Path

AUDIT_SCHEMA = {
    "type": "object",
    "properties": {
        "target": {"type": "string"},
        "pipeline_id": {"type": "string"},
        "ready_score_0_to_100": {"type": "integer"},
        "passing_checks": {"type": "array", "items": {"type": "string"}},
        "blocking_gaps": {"type": "array", "items": {"type": "string"}},
        "recommended_next_command": {"type": "string"},
    },
    "required": [
        "target",
        "pipeline_id",
        "ready_score_0_to_100",
        "passing_checks",
        "blocking_gaps",
        "recommended_next_command",
    ],
}

human_gates = list(args.get("human_gates", []))
if human_gates and not bool(args.get("dry_run", True)):
    print(
        json.dumps(
            {
                "status": "halted_human_gate",
                "human_gates": human_gates,
                "reason": "Doctrine 0 fail-closed: si_pipeline_audit refuses live mutations when human_gates are set.",
            }
        )
    )
    raise SystemExit(0)

targets = list(
    args.get(
        "targets",
        [
            {"target": "C:/Users/frank/starlight/repos/starlight-swarm", "pipeline_id": "software-dev"},
            {"target": "C:/Users/frank/starlight/repos/starlight-swarm", "pipeline_id": "ai-dev"},
            {"target": "C:/Users/frank/starlight/repos/starlight-memory", "pipeline_id": "memory"},
            {"target": "C:/Users/frank/starlight/repos/claude-code-config", "pipeline_id": "skills-workflows"},
            {"target": "C:/Users/frank/starlight/repos/starlight-design-intelligence", "pipeline_id": "web-design"},
            {"target": "C:/Users/frank/starlight/repos/publishing-house", "pipeline_id": "content"},
        ],
    )
)

phase("AuditPipelines")


ALLOWED_REPO_ROOTS = (
    Path("C:/Users/frank/starlight/repos").resolve(),
    Path("C:/Users/frank/starlight/worktrees").resolve(),
)


def resolve_repo_target(raw_target):
    try:
        resolved = Path(str(raw_target)).resolve(strict=False)
    except OSError:
        return None
    for root in ALLOWED_REPO_ROOTS:
        try:
            resolved.relative_to(root)
            return resolved
        except ValueError:
            continue
    return None


def audit_target(item):
    if isinstance(item, dict):
        target = str(item.get("target", ""))
        pipeline_id = str(item.get("pipeline_id", "software-dev"))
    else:
        target = str(item)
        pipeline_id = "software-dev"

    # 0-token deterministic local check constrained inside allowed estate repo/worktree roots
    path_obj = resolve_repo_target(target)
    if path_obj is None:
        return {
            "target": target,
            "pipeline_id": pipeline_id,
            "ready_score_0_to_100": 0,
            "passing_checks": [],
            "blocking_gaps": ["Blocked: target path escapes C:/Users/frank/starlight/repos or worktrees"],
            "recommended_next_command": "node C:/Users/frank/starlight/tools/verify-lane.mjs .",
        }
    exists = path_obj.exists()
    test_dirs = [path_obj / d for d in ("src", "src/swarm", "src/mcp", "test", "tests", "scripts/tests")]
    has_tests = any(list(d.glob("*.test.*")) or list(d.glob("test_*.py")) for d in test_dirs if d.exists())
    has_readme = (path_obj / "README.md").exists() if exists else False

    prompt = (
        f"Audit repository '{target}' for readiness in the Starlight '{pipeline_id}' pipeline.\n"
        f"Pre-flight facts (0-token scan): exists={exists}, has_tests={has_tests}, has_readme={has_readme}.\n"
        "Inspect key manifest/test files read-only inside the target repo (do NOT edit files, do NOT touch C:/ or ~ root).\n"
        "Return strict JSON scoring readiness 0..100, listing concrete passing checks, blocking gaps, and one exact CLI command to close the top gap."
    )
    return agent(
        prompt=prompt,
        schema=AUDIT_SCHEMA,
        role=f"Audit {pipeline_id}",
        model="flash",
        workspace="inherit",
    )


results = await parallel(targets, audit_target)
phase("Aggregate")
print(
    json.dumps(
        {
            "workflow": "si_pipeline_audit",
            "total": len(results),
            "results": results,
        },
        indent=2,
    )
)
