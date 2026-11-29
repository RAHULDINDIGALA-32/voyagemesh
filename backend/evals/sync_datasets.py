"""Create/update versioned LangSmith datasets from the in-repo JSONL files."""

from __future__ import annotations

import argparse
import json
import os
import uuid
from pathlib import Path

from langsmith import Client

DATASETS = Path(__file__).parent / "datasets"


def sync_file(client: Client, path: Path, project: str) -> str:
    name = f"voyagemesh-{path.stem}-v1"
    existing = list(client.list_datasets(dataset_name=name))
    dataset = existing[0] if existing else client.create_dataset(
        dataset_name=name,
        description=f"VoyageMesh {path.stem} evaluation dataset",
    )
    rows = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
    client.create_examples(
        examples=[
            {
                "inputs": {"request": row.get("request", "")},
                "outputs": {key: value for key, value in row.items() if key not in {"request", "id"}},
                # LangSmith requires UUID example IDs; keep repository IDs
                # stable by deriving a deterministic UUID from dataset + case ID.
                "id": str(
                    uuid.uuid5(
                        uuid.NAMESPACE_URL,
                        f"{name}:{row.get('id') or json.dumps(row, sort_keys=True)}",
                    )
                ),
            }
            for row in rows
        ],
        dataset_id=dataset.id,
    )
    print(f"synced {path.name}: {dataset.id} ({project})")
    return str(dataset.id)


def main() -> int:
    if not os.getenv("LANGSMITH_API_KEY"):
        raise SystemExit("LANGSMITH_API_KEY is required; this command is intentionally networked")
    client = Client()
    project = os.getenv("LANGSMITH_PROJECT", "voyagemesh-ci")
    for path in sorted(DATASETS.glob("*.jsonl")):
        sync_file(client, path, project)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

