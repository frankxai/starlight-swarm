"""si_brand_roadmap.py — Parallel TRUTH.md-grounded brand roadmap & featuremap synthesizer."""

import json
from pathlib import Path

ROADMAP_SCHEMA = {
    "type": "object",
    "properties": {
        "brand": {"type": "string"},
        "focus_ladder_tier": {"type": "string"},
        "primary_repo": {"type": "string"},
        "core_features_live": {"type": "array", "items": {"type": "string"}},
        "q1_q2_2027_priorities": {"type": "array", "items": {"type": "string"}},
        "human_gates": {"type": "array", "items": {"type": "string"}},
    },
    "required": [
        "brand",
        "focus_ladder_tier",
        "primary_repo",
        "core_features_live",
        "q1_q2_2027_priorities",
        "human_gates",
    ],
}

BRANDS_DEFAULT = [
    {"brand": "Starlight Intelligence", "primary_repo": "Starlight-Intelligence-System"},
    {"brand": "FrankX", "primary_repo": "frankx.ai-vercel-website"},
    {"brand": "Arcanea", "primary_repo": "arcanea-ai-app"},
    {"brand": "GenCreator", "primary_repo": "gencreator.ai"},
    {"brand": "Agentic Income", "primary_repo": "agenticincome"},
    {"brand": "Reality Architect", "primary_repo": "realityarchitect"},
]

if bool(args.get("smoke", False)):
    print(json.dumps({"status": "ok", "brands_configured": len(BRANDS_DEFAULT)}))
    raise SystemExit(0)

human_gates = list(args.get("human_gates", []))
if human_gates and not bool(args.get("dry_run", True)):
    print(json.dumps({"status": "halted_human_gate", "human_gates": human_gates}))
    raise SystemExit(0)

brands = list(args.get("brands", BRANDS_DEFAULT))
truth_file = Path("C:/Users/frank/starlight/TRUTH.md")
truth_excerpt = truth_file.read_text(encoding="utf-8")[:3500] if truth_file.exists() else "TRUTH_MISSING"

phase("SynthesizeRoadmaps")


def build_one(entry):
    brand = entry.get("brand", "") if isinstance(entry, dict) else str(entry)
    repo = entry.get("primary_repo", "") if isinstance(entry, dict) else ""
    prompt = (
        f"Synthesize a concise Q1-Q2 2027 product roadmap and featuremap for brand '{brand}' (primary repo: '{repo}').\n"
        "Rules from C:/Users/frank/starlight/TRUTH.md (excerpt below):\n"
        "- No Oracle/consulting offers (Frank left Oracle June 2026).\n"
        "- Align with Focus Ladder: Free Kernel -> EUR 149-199 DIY playbooks (EUR 349 all-access) -> DFY managed Cloudflare agent teams.\n"
        "- Waitlist-first before verified checkout gates; do not fabricate live URLs or revenue.\n\n"
        f"TRUTH excerpt:\n{truth_excerpt}"
    )
    return agent(
        prompt=prompt,
        schema=ROADMAP_SCHEMA,
        role=f"Roadmap {brand}",
        model="flash",
        workspace="inherit",
    )


results = await parallel(brands, build_one)
phase("Summary")
print(json.dumps({"workflow": "si_brand_roadmap", "total": len(results), "roadmaps": results}, indent=2))
