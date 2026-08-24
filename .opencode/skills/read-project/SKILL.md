---
name: read-project
description: Use when the user says "read-project", "read project", "get up to speed", "catch up", or "what's the project about" to read essential project files and summarize the architecture before discussing plans.
---

# Read Project

Read the WhatsApp Reader project files to get up to date. Follow this order:

1. `README.md` — architecture, API table, config, export semantics
2. `session_plan.md` — current state, completed work, open problems
3. `package.json` — workspace layout and scripts
4. `server/package.json` — backend dependencies
5. `web/package.json` — frontend dependencies
6. List and read **all** `.ts` files in `server/src/`
7. List and read **all** `.tsx`/`.ts` files in `web/src/`
8. `.env.example` — config defaults

## Output

After reading, produce a concise summary covering:

- **Architecture**: server/client split, data flow, key libraries
- **Key files**: important file paths with line numbers for key definitions
- **Current state**: what's working, what's in progress, open issues (from session_plan.md)
- **Data model**: how chats/messages/contacts are stored, canonical JIDs, export/persistence

Do **not** re-read `node_modules/`, media files, or minor utility files (`logger.ts`, `normalize.ts`, `util.ts`) unless specifically needed. Focus on the core flow: connection → storage → API → UI.
