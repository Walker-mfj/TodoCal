---
name: architecture-review
description: Review cross-workspace, feature or Go package dependencies in DigitalHome changes.
---

# Architecture review

Read `docs/architecture/folderStructure.md` and inspect actual imports, manifest declarations and exports. Check aliases, dynamic imports and CSS paths. A package must have no app dependencies. Keep product side effects out of shared transports.

Run `npm run check:architecture` and `make check-go-architecture` for the touched layers. Add a failing fixture when introducing an enforceable boundary. Report concrete dependency edges, affected workflows and the smallest owner change that repairs them.
