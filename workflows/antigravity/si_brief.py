"""si_brief.py — Parallel Estate Founder Brief workflow for Antigravity run_workflow."""

import json
import subprocess
from pathlib import Path

BRIEF_SCHEMA = {
    "type": "object",
    "properties": {
        "headline": {"type": "string"},
        "live_properties_healthy": {"type": "string"},
        "broken_or_alerts": {"type": "array", "items": {"type": "string"}},
        "top_3_actions": {"type": "array", "items": {"type": "string"}},
        "founder_gates_waiting": {"type": "array", "items": {"type": "string"}},
    },
    "required": [
        "headline",
        "live_properties_healthy",
        "broken_or_alerts",
        "top_3_actions",
        "founder_gates_waiting",
    ],
}

phase("Collect")
include_prs = bool(args.get("include_prs", False))
starlight_root = Path("C:/Users/frank/starlight")

# 1. Live property pulse
props_file = starlight_root / "logs" / "properties" / "latest.json"
props_summary = "PROPERTIES_MISSING"
if props_file.exists():
    raw_props = json.loads(props_file.read_text(encoding="utf-8"))
    items = (
        raw_props.get("properties")
        if isinstance(raw_props, dict) and "properties" in raw_props
        else raw_props.get("results")
        if isinstance(raw_props, dict) and "results" in raw_props
        else raw_props
    )
    if isinstance(items, list):
        ok_count = sum(
            1
            for item in items
            if item.get("ok") is True
            or (isinstance(item.get("status"), int) and 200 <= item["status"] < 400)
        )
        props_summary = f"PROPERTIES_HEALTHY={ok_count}/{len(items)}"

# 2. Daily human gate
human_gate_file = starlight_root / "logs" / "human-gate" / "latest.md"
human_gate_text = (
    human_gate_file.read_text(encoding="utf-8")[:4000]
    if human_gate_file.exists()
    else "HUMAN_GATE_MISSING"
)

# 3. Latest managed-fleet census
census_dir = starlight_root / "logs" / "managed-fleet"
census_files = sorted(census_dir.glob("census-*.md"), key=lambda p: p.stat().st_mtime, reverse=True)
if census_files:
    latest_census = census_files[0]
    census_lines = latest_census.read_text(encoding="utf-8").splitlines()[:32]
    census_text = f"CENSUS_FILE={latest_census.name}\n" + "\n".join(census_lines)
else:
    census_text = "CENSUS_MISSING"

# 4. Optional ready open PR query
ready_prs_text = ""
if include_prs:
    proc = subprocess.run(
        [
            "gh",
            "api",
            "search/issues?q=is:pr+is:open+draft:false+user:frankxai&per_page=8",
            "--jq",
            '"READY_OPEN_FRANKXAI=" + (.total_count|tostring), '
            '(.items[] | (.repository_url | split("/")[-2:] | join("/")) + "#" + (.number|tostring) + " " + .title)',
        ],
        capture_output=True,
        text=True,
        timeout=15,
    )
    ready_prs_text = proc.stdout.strip() if proc.returncode == 0 else f"GH_ERR: {proc.stderr.strip()}"

log(f"Collected estate signals: {props_summary}")

phase("Synthesize")
prompt = (
    "Synthesize a crisp, factual Founder Cockpit brief strictly from the verified local estate outputs below. "
    "Never invent numbers or URLs not shown in the inputs.\n\n"
    f"=== PROPERTIES ===\n{props_summary}\n\n"
    f"=== HUMAN GATE ===\n{human_gate_text}\n\n"
    f"=== FLEET CENSUS ===\n{census_text}\n\n"
    + (f"=== READY PRS ===\n{ready_prs_text}\n" if include_prs else "")
)

brief = await agent(
    prompt=prompt,
    schema=BRIEF_SCHEMA,
    role="Founder Brief Synthesizer",
    model="flash",
    workspace="inherit",
)

log(f"Brief synthesized: {brief['headline']}")
print(json.dumps(brief, indent=2))
