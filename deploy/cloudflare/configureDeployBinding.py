"""Configure optional bindings in the deployment checkout only."""
import json
import os
from pathlib import Path
import re

service = os.getenv("DEPLOY_VPC_SERVICE_ID", "")
expense = os.getenv("NEXT_PUBLIC_EXPENSE_ENABLED") == "true"
path = Path(__file__).with_name("wrangler.jsonc")
config = json.loads(path.read_text())

if service:
    if not re.fullmatch(r"[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}", service):
        raise SystemExit("Invalid DEPLOY_VPC_SERVICE_ID")
    bindings = config["vpc_services"]
    if any(b["service_id"].lower() == service.lower() for b in bindings):
        raise SystemExit("Deployment VPC service must be separate from API")
    bindings.append({"binding": "TODOCAL_DEPLOY", "service_id": service, "remote": True})

if expense:
    assets = json.loads((path.parent.parent / "expense/wrangler.jsonc").read_text())
    config.setdefault("services", []).append({"binding": "EXPENSE", "service": assets["name"]})
    config["assets"]["run_worker_first"].extend(["/expense", "/expense/*"])

if service or expense:
    path.write_text(json.dumps(config, indent=2) + "\n")
