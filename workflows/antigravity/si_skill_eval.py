"""si_skill_eval.py — Parallel static + semantic quality evaluator for SKILL.md packs."""

import json
import re
from pathlib import Path

EVAL_SCHEMA = {
    "type": "object",
    "properties": {
        "skill_path": {"type": "string"},
        "skill_name": {"type": "string"},
        "verdict": {"type": "string", "enum": ["keep-core", "trim-progressive", "merge-duplicate", "archive-broken"]},
        "has_frontmatter": {"type": "boolean"},
        "dollar_digit_count": {"type": "integer"},
        "line_count": {"type": "integer"},
        "notes": {"type": "array", "items": {"type": "string"}},
    },
    "required": [
        "skill_path",
        "skill_name",
        "verdict",
        "has_frontmatter",
        "dollar_digit_count",
        "line_count",
        "notes",
    ],
}

DOLLAR_DIGIT_RE = re.compile(r"\$\d")
ALLOWED_SKILL_ROOTS = (
    Path("C:/Users/frank/.agents/skills").resolve(),
    Path("C:/Users/frank/.gemini/config/skills").resolve(),
    Path("C:/Users/frank/.codex/skills").resolve(),
    Path("C:/Users/frank/starlight/repos").resolve(),
    Path("C:/Users/frank/starlight/worktrees").resolve(),
)


def is_contained_skill_file(raw_path):
    try:
        resolved = Path(str(raw_path)).resolve(strict=False)
    except OSError:
        return None
    if resolved.name.lower() != "skill.md":
        return None
    for root in ALLOWED_SKILL_ROOTS:
        try:
            resolved.relative_to(root)
            return resolved
        except ValueError:
            continue
    return None

human_gates = list(args.get("human_gates", []))
if human_gates and not bool(args.get("dry_run", True)):
    print(
        json.dumps(
            {
                "status": "halted_human_gate",
                "human_gates": human_gates,
                "reason": "Doctrine 0 fail-closed: read-only eval only.",
            }
        )
    )
    raise SystemExit(0)

skill_paths = list(args.get("skill_paths", []))
if not skill_paths:
    print(json.dumps({"evaluated": [], "note": "Pass args={'skill_paths': ['.../SKILL.md']}"}))
    raise SystemExit(0)

phase("EvalSkills")


def eval_one(raw_path):
    contained = is_contained_skill_file(raw_path)
    if contained is None:
        return {
            "skill_path": str(raw_path),
            "skill_name": Path(str(raw_path)).name,
            "verdict": "archive-broken",
            "has_frontmatter": False,
            "dollar_digit_count": 0,
            "line_count": 0,
            "notes": ["Blocked: path must resolve to a SKILL.md inside an allowed Starlight/harness skills root"],
        }
    p = contained
    name = p.parent.name
    if not p.is_file():
        return {
            "skill_path": str(p),
            "skill_name": name,
            "verdict": "archive-broken",
            "has_frontmatter": False,
            "dollar_digit_count": 0,
            "line_count": 0,
            "notes": ["SKILL.md missing on disk"],
        }

    text = p.read_text(encoding="utf-8", errors="replace")
    lines = text.splitlines()
    has_fm = text.lstrip().startswith("---")
    dd_count = len(DOLLAR_DIGIT_RE.findall(text))
    line_count = len(lines)

    prompt = (
        f"Evaluate SKILL.md '{p}' ({name}).\n"
        f"Deterministic metrics: lines={line_count}, has_frontmatter={has_fm}, dollar_digit_count={dd_count}.\n"
        "Read the file read-only and classify verdict as:\n"
        "- keep-core: concise (<250 lines), zero $<digit>, concrete commands/verification\n"
        "- trim-progressive: useful domain knowledge but >250 lines or has $<digit> tokens needing cleanup\n"
        "- merge-duplicate: overlaps another canonical skill name without distinct protocol\n"
        "- archive-broken: empty stub or obsolete dead reference\n"
        "Return strict JSON matching schema."
    )
    return agent(
        prompt=prompt,
        schema=EVAL_SCHEMA,
        role=f"Eval {name}",
        model="flash_lite",
        workspace="inherit",
    )


results = await parallel(skill_paths, eval_one)
phase("Summary")
print(json.dumps({"workflow": "si_skill_eval", "total": len(results), "results": results}, indent=2))
