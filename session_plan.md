# WhatsApp Reader Continuity Doc

> ⚠️ **Do NOT verify.** The user verifies everything themselves. Never run typecheck, tests, builds, uploads, or smoke tests on your own — write the code and stop. See `AGENTS.md` and the `read-project` skill.

> Status: written to hand off to the next LLM session. **Read this + README.md first — do NOT re-read every file.**
> Project: `whatsappreader_ui` (monorepo: `server/` backend, `web/` frontend). No git commits yet.

## 1. Get up to date (read in this order, nothing else needed)

| Step | Read | Why |
| --- | --- | --- |
| 1 | `README.md` | Full architecture, API table, config, export/upload semantics |
| 2 | `OFFLINE_EXPORT_PLAN.md` (this file) | Current problem + the plan below |
| 3 | `server/src/routes.ts` | `POST /api/export` handler (the bug), `GET /api/chats` (offline filter already added) |
| 4 | `server/src/exporter.ts` | `ExportOptions` + `exportChat()` (where the offline guard goes) |
| 5 | `web/src/components/ExportDialog.tsx` | "Include media" checkbox + `startExport` (frontend change) |
| 6 | `web/src/components/ChatView.tsx` | `<ExportDialog>` usage — must pass `connected` prop |

**Do NOT read** (time-wasters): `node_modules/`, the `server/data/exports/*/media/` files, `baileys` internals, `web/src/components/{Login,LogsPanel,Avatar,MessageBubble}.tsx`, `server/src/{logger,normalize,util}.ts`. Only open those if a step needs them.

## 2. Environment / commands (Windows quirks — important)

- PowerShell blocks `npm.ps1` → use **`npx.cmd`** for one-off tsc etc. (e.g. `npx.cmd tsc --noEmit -p server/tsconfig.json`).
- Dev servers: `npm run dev` runs both. Server runs with cwd = `server/`, so **all runtime paths resolve under `server/data/`** (`auth/`, `exports/`, `starred.json`). Root `data/` was deleted (stale).
- The server runs via `tsx watch` → **saves to `server/src/*` auto-restart the server** and it reconnects to WhatsApp (state becomes `open`).
- Offline mode is explicit: `status.offline === true` (set via `POST /api/offline` or App's auto-offline when `chats > 0` and not connected).
- `.env`: `server/.env` (gitignored) sets `FIREBASE_SERVICE_ACCOUNT_PATH=../reportbuilder-180eb-6dcc514dad48.json`. Firebase project used: `se9uHETq825r6g72XNcV` ("Kum Fatt").

## 3. What is already done (recent session — do not redo)

1. **Message display overflow fixed** — `ChatView.tsx <main>` + `Thread.tsx` root now have `min-h-0`; `App.tsx` root has `overflow-hidden`. Thread scrolls internally, never overlaps the logs bar.
2. **Smart autoscroll toggle** in `Thread.tsx` toolbar (default ON): pins to newest while at/near bottom (~120px), pauses when scrolled up, resumes when back at bottom.
3. **Date-range export/upload filter** — optional From/To date inputs in ExportDialog (UTC day boundaries) → `fromTs`/`toTs` in `POST /api/export` → filtered in `exportChat()` (exporter) and `uploadChatExport()` (firebaseSync, new `range?` param). Applied to **both** local export and Firebase upload. Records `range` in `chat.json`/`manifest.json`. No pause/resume controls (user dropped them in favor of date control).
4. **Offline chat-list filter** — `GET /api/chats` now hides non-exported/non-starred chats when `status.offline` (verified working: returns exactly the 2 saved chats).

Key data model facts (from README + earlier sessions):
- In-memory store only; persistence = export folders (`server/data/exports/<canonicalJid>/`) + `server/data/starred.json`.
- Canonical JIDs: device suffix stripped, `@lid` → `@s.whatsapp.net` (mappings learned from live events). One row per chat, always.
- Local export is **incremental/cumulative**: `chat.json` merges across runs; already-exported message IDs are skipped (media never re-downloaded/retried).
- Firebase upload is **idempotent**: dedups on existing `update_info` docs for `(chatId, messageId)`; only text/image/video; media only when `media.status === 'downloaded'`.

## 4. The current problem

1. **Export errors in offline mode.** `POST /api/export` with `includeMedia: true` (the dialog default) returns `400 "not connected to WhatsApp — media export requires a linked phone"` when there's no socket.
2. **Offline must only upload previously-exported data.** Offline exports/uploads should operate on existing export folders only — never pull in new/live in-memory data (which can otherwise leak into the folder and get uploaded).

## 5. Plan (file-by-file)

### `server/src/exporter.ts`
- `ExportOptions` add `offline?: boolean`.
- In `exportChat()`:
  - **Guard:** after loading existing `chat.json`/`manifest.json`, if `options.offline && existing.length === 0` → return `{ ok:false, error: 'no previously exported data for this chat — connect to WhatsApp to export it' }` (do **not** create/write an empty folder offline).
  - **Loop:** skip messages not already exported when offline → `if (options.offline && !seen.has(norm.id)) continue`. Net effect: offline export only rewrites already-exported data idempotently (`newCount = 0`, no new messages, no media download attempted).

### `server/src/routes.ts` (`POST /api/export`)
- **Remove** the 400 guard `if (includeMedia && !sock) { ... }`.
- Compute `const offline = baileys.getStatus().offline === true`.
- Pass `offline` into `exportChats(store, sock, exportsDir, { jids, includeMedia, fromTs, toTs, offline }, ...)`.
- Upload block unchanged — it already reads `result.exportDir/chat.json` (i.e. only previously-exported data) and skips `!result.ok`.

### `web/src/components/ChatView.tsx`
- Pass `connected` to `<ExportDialog open={...} onClose={...} chats={chats} connected={connected} />`.

### `web/src/components/ExportDialog.tsx`
- Props add `connected: boolean`.
- `useEffect(() => { if (!connected) setIncludeMedia(false) }, [connected])`.
- Disable the "Include media" checkbox when `!connected` (title: "requires a linked phone").
- When `!connected`, show a note: "Offline — only previously exported data will be exported/uploaded; media requires a linked phone."
- Keep the Firebase project dropdown enabled (offline upload of previously-exported data is the point).

### `README.md`
- Document offline export behavior: offline = re-export + upload of previously-exported data only; media requires a linked phone; new chats/messages require a connection.

## 6. Edge cases / decisions (confirmed direction)

- Offline + `includeMedia: true` → no media download attempted (new messages skipped; existing messages already in folder). No error.
- Offline + starred-but-never-exported chat → `ok: false` with the clear error above (no empty folder, nothing uploaded).
- Connected + `includeMedia: false` → unchanged (text-only export, media `skipped`).
- While connected, export works exactly as before (media download + optional Firebase upload; can be slow for big chats).
- Upload stays idempotent; re-running after an interrupted run skips already-uploaded messages.

## 7. Verification

- `npx.cmd tsc --noEmit -p server/tsconfig.json` and `-p web/tsconfig.json`.
- Manual offline: server offline → export a saved chat → succeeds, folder unchanged in content (`exportedAt` bumps), no media download; with a Firebase project selected → uploads only previously-exported messages (text + previously-downloaded media).
- Manual offline: attempt export of a starred-not-exported chat → clear error, no folder created.
- Manual online: normal export still works (messages + media + upload).

## 8. Last-session notes / warnings

- A test `POST /api/export` (jids=[`120363220762219930@g.us`], includeMedia, projectId=`se9uHETq825r6g72XNcV`) ran while the phone was connected and may have **partially uploaded messages to Firebase** before the server was restarted. Re-running is safe (dedup), but expect some `update_info` docs already present for that chat.
- Current store (post-restart, connected): `chats: 2, messages: 2527, contacts: 3`; export folders = `120363220762219930@g.us` (ECS - Project HDD, 1844 msgs) and `120363427812227659@g.us` (ECS/KFE BAN, 682 msgs); both starred in `server/data/starred.json`.