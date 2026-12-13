"""si_ship.py — Staged Plan -> Build (isolated branch) -> Verify pipeline with bounded repairs."""

import json

PLAN_SCHEMA = {
    "type": "object",
    "properties": {
        "spec": {"type": "string"},
        "files_to_touch": {"type": "array", "items": {"type": "string"}},
        "acceptance_checks": {"type": "array", "items": {"type": "string"}},
        "blocking_human_gates": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["spec", "files_to_touch", "acceptance_checks", "blocking_human_gates"],
}

BUILD_SCHEMA = {
    "type": "object",
    "properties": {
        "branch": {"type": "string"},
        "commit_sha": {"type": "string"},
        "tests_passed": {"type": "boolean"},
        "summary": {"type": "string"},
    },
    "required": ["branch", "commit_sha", "tests_passed", "summary"],
}

VERIFY_SCHEMA = {
    "type": "object",
    "properties": {
        "passed": {"type": "boolean"},
        "findings": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["passed", "findings"],
}


async def run_ship():
    goal = str(args.get("goal", "")).strip()
    repo_path = str(args.get("repo_path", "")).strip()
    skills = list(args.get("skills", []))[:3]
    router_human_gates = list(args.get("human_gates", []))
    max_repair_rounds = min(max(int(args.get("max_repair_rounds", 2)), 0), 2)

    if not goal:
        raise ValueError("args['goal'] is required")

    if router_human_gates:
        log(f"Halting fail-closed on si-router Doctrine 0 human gates: {router_human_gates}")
        print(
            json.dumps(
                {"status": "held_for_human_gate", "source": "si-router", "human_gates": router_human_gates},
                indent=2,
            )
        )
        return

    phase("Plan")
    plan_prompt = (
        f"Goal: {goal}\n"
        f"Target repo: {repo_path or '(current workspace)'}\n"
        f"Selected skills (load before designing): {', '.join(skills) or 'none'}\n\n"
        "Produce a minimal surgical spec, exact files_to_touch, runnable acceptance_checks, "
        "and list any Doctrine 0 blocking_human_gates (money, credentials, dns, external-send, frank-paths, destructive)."
    )
    plan = await agent(
        prompt=plan_prompt,
        schema=PLAN_SCHEMA,
        role="Architect",
        model="pro",
        workspace="inherit",
    )
    log(f"Plan ready ({len(plan['files_to_touch'])} files, gates={plan['blocking_human_gates']})")

    if plan["blocking_human_gates"]:
        log("Halting fail-closed on Doctrine 0 blocking human gates.")
        print(json.dumps({"status": "held_for_human_gate", "source": "architect", "plan": plan}, indent=2))
        return

    phase("Build")
    builder = agent(
        prompt=(
            f"Implement this spec cleanly in {repo_path or 'the workspace'} with minimal surgical diffs and tests.\n"
            f"Skills: {', '.join(skills) or 'none'}\n"
            f"Spec: {plan['spec']}\n"
            f"Acceptance checks: {plan['acceptance_checks']}\n"
            "Push commits to an agent/antigravity/* branch before returning."
        ),
        role="Isolated Builder",
        model="inherit",
        workspace="branch",
    )
    build_res = await builder("Execute build and tests now.", BUILD_SCHEMA)
    log(f"Initial build: branch={build_res['branch']} tests_passed={build_res['tests_passed']}")

    phase("Verify")
    round_num = 0
    verdict = None
    while round_num <= max_repair_rounds:
        checks = await parallel(
            ["visual-qa", "gate-reviewer"],
            lambda role_id: agent(
                prompt=(
                    f"Act as independent '{role_id}' on commit {build_res['commit_sha']} "
                    f"(branch {build_res['branch']}). Verify acceptance checks: {plan['acceptance_checks']}. "
                    "Report passed=true only if zero P0/P1 defects exist."
                ),
                schema=VERIFY_SCHEMA,
                role=f"Verify ({role_id})",
                model="flash" if role_id == "visual-qa" else "pro",
                workspace="inherit",
            ),
        )
        all_passed = all(c["passed"] for c in checks) and build_res["tests_passed"]
        all_findings = [f for c in checks for f in c["findings"]]
        verdict = {"round": round_num, "passed": all_passed, "findings": all_findings}
        if all_passed or round_num == max_repair_rounds:
            break
        round_num += 1
        log(f"Repair round {round_num}/{max_repair_rounds}: {len(all_findings)} finding(s)")
        build_res = await builder(
            f"Fix these exact verification findings and re-run tests:\n{all_findings}",
            BUILD_SCHEMA,
        )

    del builder
    print(
        json.dumps(
            {"status": "ready" if verdict["passed"] else "needs_review", "plan": plan, "build": build_res, "verify": verdict},
            indent=2,
        )
    )


await run_ship()
