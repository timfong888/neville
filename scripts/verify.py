"""Factory v1. Execute trusted repository commands without a shell."""
import datetime
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
MODES = ("quick", "full", "release", "smoke")


def select(config, args):
    if config["version"] != 1 or not config["product"]:
        raise ValueError("invalid version or product")
    checks = config["checks"]
    criteria = {}
    if len(args) == 1 and args[0] in MODES:
        names = [name for name, spec in checks.items() if args[0] in spec["modes"]]
    elif len(args) == 2 and args[0] == "check":
        names = [args[1]]
    elif len(args) == 2 and args[0] == "ticket" and args[1].isdigit():
        criteria = config["tickets"][args[1]]
        names = []
        for criterion, refs in criteria.items():
            if (not criterion.startswith("AC-" + args[1] + "-")
                    or not isinstance(refs, list) or not refs):
                raise ValueError("invalid criterion " + criterion)
            names.extend(refs)
    else:
        raise ValueError("expected quick|full|release|smoke|check NAME|ticket NUMBER")
    if not names:
        raise ValueError("no checks selected")
    for name in names:
        spec = checks[name]
        if not isinstance(spec["modes"], list) or set(spec["modes"]) - set(MODES):
            raise ValueError("invalid modes for " + name)
        if "pending" in spec and "command" not in spec and spec["pending"]:
            continue
        cmd = spec["command"]
        if ("pending" in spec or not isinstance(cmd, list) or not cmd
                or not all(isinstance(s, str) and s for s in cmd)
                or any("passWithNoTests" in s for s in cmd)):
            raise ValueError("invalid or permissive command for " + name)
    return list(dict.fromkeys(names)), criteria


def run(name, spec):
    row = {"name": name}
    start = time.monotonic()
    if "pending" in spec:
        row.update(status="pending", reason=spec["pending"])
    else:
        try:
            code = subprocess.run(spec["command"], cwd=ROOT).returncode
            row.update(status="failed" if code else "passed", exit_code=code)
        except OSError as exc:
            row.update(status="blocked", reason=str(exc))
    row["seconds"] = round(time.monotonic() - start, 3)
    print(name, row["status"], row.get("reason", ""), flush=True)
    return row


def main(args):
    out = ROOT / ".factory/verification.json"
    out.parent.mkdir(exist_ok=True)
    out.unlink(missing_ok=True)
    env = os.environ
    report = dict(contract_version=1, mode=args[0] if args else None,
                  ticket=args[1] if len(args) == 2 and args[0] == "ticket" else None,
                  build=env.get("FACTORY_BUILD"), environment=env.get("FACTORY_ENV", "local"),
                  evidence=env.get("FACTORY_EVIDENCE_URL"), checks=[], result="blocked")
    try:
        config = json.loads((ROOT / ".factory/contract.yaml").read_text())
        report["product"] = config["product"]
        report["commit"] = subprocess.check_output(
            ["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
        report["dirty"] = bool(subprocess.check_output(["git", "status", "--porcelain"], cwd=ROOT))
        names, report["criteria"] = select(config, args)
        for name in names:
            report["checks"].append(run(name, config["checks"][name]))
        states = {r["status"] for r in report["checks"]}
        report["result"] = next(s for s in ("failed", "blocked", "pending", "passed") if s in states)
    except (OSError, KeyError, ValueError, TypeError, AttributeError, subprocess.CalledProcessError) as exc:
        report["error"] = str(exc)
        print("Verification blocked:", exc, file=sys.stderr)
    report["finished_at"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
    with tempfile.NamedTemporaryFile(dir=out.parent, mode="w", delete=False) as tmp:
        json.dump(report, tmp, indent=2)
        tmp.write("\n")
    os.replace(tmp.name, out)
    return {"passed": 0, "failed": 1}.get(report["result"], 2)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
