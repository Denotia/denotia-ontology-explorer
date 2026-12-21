#!/usr/bin/env python3
"""
Optional Differential Validator Parity Check against Apache Ossie's reference
Python `validation/validate.py` when a sibling `../ossie` checkout is present.
"""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OSSIE_VALIDATE = ROOT.parent / "ossie" / "validation" / "validate.py"


def run_ts_check(target: Path) -> bool:
    npx_cmd = "npx.cmd" if sys.platform == "win32" else "npx"
    proc = subprocess.run(
        [npx_cmd, "tsx", str(ROOT / "packages/core/src/cli/check-workspace.ts"), str(target), "--json"],
        cwd=str(ROOT),
        capture_output=True,
        text=True,
        check=False,
    )
    payload = json.loads(proc.stdout)
    return bool(payload["ok"])


def main() -> int:
    if not OSSIE_VALIDATE.is_file():
        print(f"SKIP: Sibling Apache Ossie validator not found at {OSSIE_VALIDATE}")
        return 0

    cases = [
        (ROOT / "fixtures/ossie-flights/flights.ontology.yaml", "ontology/ontology.json", True),
        (ROOT / "fixtures/ossie-flights/flights.semantic_model.yaml", "core-spec/ossie-schema.json", True),
        (ROOT / "fixtures/ossie-foaf/foaf_owl_import.yaml", "ontology/ontology.json", True),
        (ROOT / "fixtures/invalid/01-duplicate-key.yaml", "ontology/ontology.json", False),
        (ROOT / "fixtures/invalid/02-non-json-extension.yaml", "core-spec/ossie-schema.json", False),
        (ROOT / "fixtures/invalid/03-unresolved-extends.yaml", "ontology/ontology.json", False),
        (ROOT / "fixtures/invalid/08-invalid-qname-prefix.yaml", "ontology/ontology.json", False),
    ]

    for fixture_path, schema_rel, expected_valid in cases:
        py_proc = subprocess.run(
            [
                sys.executable,
                str(OSSIE_VALIDATE),
                "--schema",
                str(ROOT.parent / "ossie" / schema_rel),
                str(fixture_path),
            ],
            cwd=str(ROOT.parent / "ossie"),
            capture_output=True,
            text=True,
            check=False,
        )
        py_ok = py_proc.returncode == 0
        ts_ok = run_ts_check(fixture_path)
        print(f"{fixture_path.name}: python_ok={py_ok}, ts_ok={ts_ok}, expected={expected_valid}")
        if py_ok != expected_valid or ts_ok != expected_valid:
            print(f"PARITY MISMATCH on {fixture_path}:\nPython stderr: {py_proc.stderr}")
            return 1

    print(f"Differential parity OK across {len(cases)} reference fixtures.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
