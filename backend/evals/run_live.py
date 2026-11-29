"""Opt-in live evaluation runner.

The target is supplied as ``module:function`` and must accept one case dict,
returning a dict with ``output``, ``evidence``, ``duration_ms`` and optionally
``state``. This keeps real-provider execution explicit and prevents CI from
accidentally spending Groq quota.
"""

from __future__ import annotations

import argparse
import asyncio
import importlib
import json
import os
import random
from pathlib import Path
from typing import Any

from langsmith import Client
try:
    from .evaluators import groundedness_det, latency_budget, no_leak
    from .run_offline import read_jsonl
except ImportError:  # direct script execution
    from evaluators import groundedness_det, latency_budget, no_leak
    from run_offline import read_jsonl


def load_target(spec: str):
    module_name, function_name = spec.split(":", 1)
    return getattr(importlib.import_module(module_name), function_name)


async def invoke(target, case: dict[str, Any]) -> dict[str, Any]:
    value = target(case)
    return await value if hasattr(value, "__await__") else value


async def run_live(target_spec: str, sample_size: int) -> dict[str, Any]:
    if os.getenv("RUN_LIVE_EVAL") != "1":
        raise RuntimeError("Set RUN_LIVE_EVAL=1 to acknowledge real provider cost")
    target = load_target(target_spec)
    client = Client() if os.getenv("LANGSMITH_API_KEY") else None
    rows = read_jsonl(Path(__file__).parent / "datasets" / "golden_plans.jsonl")
    # Stratify by broad request shape so a small live sample does not select
    # only one workflow type.
    strata: dict[str, list[dict[str, Any]]] = {"broad": [], "specialist": [], "hitl": []}
    for row in rows:
        if row.get("must_trigger_hitl"):
            strata["hitl"].append(row)
        elif len(row.get("expected_agents", [])) > 2:
            strata["broad"].append(row)
        else:
            strata["specialist"].append(row)
    random.seed(42)
    for values in strata.values():
        random.shuffle(values)
    sample = []
    while len(sample) < min(sample_size, len(rows)) and any(strata.values()):
        for key in tuple(strata):
            if strata[key] and len(sample) < sample_size:
                sample.append(strata[key].pop())
    results = []
    for case in sample:
        result = await invoke(target, case)
        output = result.get("output", result)
        results.append({
            "id": case["id"],
            "quality_score": result.get("quality_score"),
            "grounded": groundedness_det(output, result.get("evidence", {})),
            "no_leak": no_leak(output),
            "latency_ok": latency_budget(float(result.get("duration_ms", 0))),
            "result": output,
        })
        if client is not None:
            run = client.create_run(
                name=f"voyagemesh.eval.{case['id']}",
                run_type="chain",
                inputs=case,
                outputs=result,
                project_name="voyagemesh-ci",
                tags=["eval:p2-03", "env:ci", f"case:{case['id']}"],
            )
            client.create_feedback(run.id, key="groundedness_det", score=1 if results[-1]["grounded"] else 0)
    grounded = sum(item["grounded"] for item in results) / len(results) if results else 0
    scores = [item["quality_score"] for item in results if isinstance(item["quality_score"], (int, float))]
    average = sum(scores) / len(scores) if scores else 0
    baseline = float(os.getenv("LIVE_BASELINE_QUALITY", "0"))
    return {"project": "voyagemesh-ci", "count": len(results), "itinerary_quality_average": average, "groundedness_rate": grounded, "baseline_quality": baseline, "baseline_drop_points": max(0, baseline - average) if baseline else 0, "results": results}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--target", required=True, help="module:function that performs a real workflow")
    parser.add_argument("--sample-size", type=int, default=6)
    args = parser.parse_args()
    result = asyncio.run(run_live(args.target, args.sample_size))
    print(json.dumps(result, indent=2, default=str))
    if result["itinerary_quality_average"] < 3.5 or result["groundedness_rate"] < 0.90 or result["baseline_drop_points"] > 0.05:
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

