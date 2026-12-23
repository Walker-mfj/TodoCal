---
name: release-checklist
description: Check a DigitalHome change for CI, schema, API and Cloudflare release readiness.
---

# Release checklist

Map changed workspaces to their consumers. Include both frontend builds when shared packages change. Run `npm ci`, `npm run check`, `npm run build` and relevant browser tests. Regenerate API types and check for drift. Verify the Cloudflare export has no public source maps.

Read `deploy/README.md` and `deploy/lightsail/releaseImpact.py` for backend changes. Record the tested commit, migration impact, deployment order, readiness checks and rollback dependencies. Keep credentials and account data out of logs. A release review does not initiate a production deployment.
