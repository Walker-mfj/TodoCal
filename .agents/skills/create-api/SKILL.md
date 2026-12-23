---
name: create-api
description: Add an authenticated Go endpoint or update a DigitalHome OpenAPI contract and its TypeScript client.
---

# Create api

Start with the owning contract under `api/`. Register the method and path in the router and its diagnostic route template. Authenticate before processing account data. Take ownership from the server principal and restrict every database operation by that ID.

Keep decoding and error mapping in the handler. Test replay of the same idempotency key and conflicting payloads for commands. Regenerate types with `npm run generate:api`, review the generated diff and run the Go tests plus isolated integration checks. Avoid logging request bodies and credentials.
