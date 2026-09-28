# WhatsApp Reader

A local, view-only WhatsApp reader built with **Baileys** + **Node/Express/Socket.IO** on the backend and **React + Vite + Tailwind** on the frontend.

> **For AI/editing sessions:** do not run verification (typecheck, tests, builds, uploads, smoke tests) — the user verifies everything themselves. See `AGENTS.md`.

Scan a QR code with your phone to link your account, then browse your chats and messages in the browser. A live log panel shows every step of login, history sync, and message processing.

## Requirements

- Node.js 20+ (tested on Node 26)

## Getting started

```bash
npm install
npm run dev
```

- Frontend: http://localhost:5173
- Backend API: http://localhost:3001

Open the UI, scan the QR with your phone (WhatsApp → Settings → Linked devices → Link a device), and wait for the full history sync to finish. Watch progress in the log panel at the bottom of the screen.

## Configuration

Copy `.env.example` to `.env` to override defaults. The server loads `.env` relative to its working directory, which is `server/` when run via the npm workspaces (`npm run dev` / `npm run dev -w server`), so the live file is **`server/.env`**.

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3001` | Backend HTTP port |
| `LOG_LEVEL` | `debug` | App log verbosity (`trace`/`debug`/`info`/`warn`/`error`) |
| `BAILEYS_LOG_LEVEL` | `info` | Baileys internal log verbosity forwarded to the log panel |
| `FIREBASE_SERVICE_ACCOUNT_PATH` | *(unset)* | Path (relative to `server/`) to a Firebase service-account JSON. When set, the Export dialog gains an **Upload to Firebase** project dropdown. Example: `../reportbuilder-180eb-6dcc514dad48.json` |
| `LLM_API_URL` | `https://opencode.ai/zen/go/v1/chat/completions` | OpenAI-compatible chat-completions endpoint used by the **LLM Chat** feature (OpenCode Go) |
| `LLM_MODEL` | `glm-5.3-flash` | Model id sent to `LLM_API_URL` |
| `LLM_API_KEY_GO` | *(unset)* | OpenCode Go API key — required with the default `LLM_API_URL` |
| `LLM_API_KEY` | *(unset)* | OpenCode Zen API key — fallback for the Go endpoint; required only if `LLM_API_URL` points at the Zen endpoint (`https://opencode.ai/zen/v1/chat/completions`) |

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Run backend + frontend dev servers together |
| `npm run dev:server` | Backend only (`tsx watch`) |
| `npm run dev:web` | Frontend only (Vite) |
| `npm run build` | Build frontend + backend |
| `npm start` | Serve the built app from one Node process (after `npm run build`) |
| `npm run typecheck` | Type-check both packages |

## How it works

- **Login** — Baileys `useMultiFileAuthState` persists your session in `data/auth/`. On first run a QR code is generated and streamed to the UI over Socket.IO.
- **History sync** — the socket connects with `syncFullHistory: true` and a desktop browser profile, so WhatsApp pushes your existing chats, contacts, and messages via `messaging-history.set` in chunks (with 0–100% progress).
- **Storage** — an in-memory store holds all chats/messages/contacts/contacts while the server runs. No database is used. Persistence is limited to the export folders under `data/exports/` (loaded at startup so exported chats are readable even without a linked phone) and the star list in `data/starred.json`. Chat IDs are canonicalized (device suffixes stripped, WhatsApp `@lid` IDs mapped back to `@s.whatsapp.net`), so a contact migrated to LID appears once, not twice.
- **Starred chats** — the ★ button in the chat list pins a chat to the top and records it in `data/starred.json`, so it survives restarts and shows even if the chat itself was never exported.
- **Auto-export** — starred chats are exported automatically (messages + media), no UI required. Triggers: when the connection is caught up with offline messages, when a full history sync completes, when new messages arrive in a starred chat (live), and a catch-up pass ~20s after every (re)connect for anything missed while the server was off. Exports are incremental — each run merges only new messages into `data/exports/<jid>/chat.json`, anchored at the last exported timestamp minus a 24h grace window (so late-arriving backfill is still caught, and ID-dedup prevents duplicates); a chat with no existing export is exported in full. Messages older than that anchor that were never exported are only picked up by a manual export with empty date bounds. Media failures are logged to the server console and recorded in `manifest.json`.
- **Realtime** — new messages and chat changes are pushed to the UI live via Socket.IO.
- **Logging** — a structured logger records every step (auth, socket, history, store, messages, chats) to the console, a ring buffer (`GET /api/logs`), and the live log panel.

## API

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/status` | Connection status + store stats |
| GET | `/api/logs` | Recent log entries (ring buffer) |
| DELETE | `/api/logs` | Clear log buffer |
| GET | `/api/chats` | Chat list (name, last message, unread, starred) — starred first |
| GET | `/api/chats/:jid` | Chat detail incl. avatar URL + starred flag |
| GET | `/api/chats/:jid/messages?limit=50&before=<ts>` | Paginated messages (newest first) |
| POST | `/api/chats/:jid/load-older` | Ask the phone for older history |
| POST | `/api/chats/:jid/star` | Star/unstar a chat (`{ starred: boolean, name?: string }`) |
| GET | `/api/contacts/:jid` | Contact / group name info |
| POST | `/api/groups/:jid/refresh` | Fetch + cache group metadata |
| POST | `/api/logout` | Log out the linked device |
| POST | `/api/export` | Export selected chats (`{ jids: string[], includeMedia?: boolean, projectId?: string, fromTs?: number, toTs?: number }`) to `data/exports/<jid>/` as JSON + downloaded media. When `projectId` is set, uploads text/image/video messages to Firebase after the local export and returns `upload: { total, uploaded, skipped }` per chat. `fromTs`/`toTs` (unix seconds) optionally restrict export + upload to a message time window |
| GET | `/api/exports` | List completed exports |
| GET | `/api/firebase/projects` | Firebase `projects` collection (`{ configured: boolean, projects: [{ id, name }] }`) — drives the upload dropdown |
| POST | `/api/llm/chat` | Send a message to the LLM chat (`{ message, chatJid }`). Loads the chat's messages + Firebase projects as context, calls the LLM API (`LLM_API_URL`, default OpenCode Go), writes any categorizations as ids files under `data/sorted/`, returns `{ reply, sorted }` |
| DELETE | `/api/llm/chat` | Clear the in-memory LLM chat history |
| GET | `/api/llm/starred-chats` | List starred chats for the LLM chat selector |
| GET | `/api/llm/sorted` | Read the ids files in `data/sorted/` and resolve message IDs to full messages |
| POST | `/api/llm/upload` | Read all ids files in `data/sorted/` and upload the referenced messages to Firebase `update_info` (idempotent, dedups on `chatId+messageId`) |

## Export

The **Export** button in the chat sidebar lets you pick a few chats and export them to `data/exports/<jid>/` (the canonical WhatsApp JID, e.g. `120363220762219930@g.us`):

- `chat.json` — machine-readable export with all message fields (id, ts, sender, type, text, media info, plus the raw WhatsApp message), including a `contacts` map of sender names. **Cumulative:** re-exporting a chat merges new messages into the existing file instead of overwriting.
- `manifest.json` — summary of counts and any media that could not be downloaded (also cumulative).
- `media/` — downloaded images, videos, audio/voice notes, documents, and stickers, named `<timestamp>_<messageId>.<ext>`.

**Incremental re-export:** re-running an export for the same chat only processes message IDs not already in the folder's `chat.json` (a folder with no `chat.json` — e.g. an interrupted earlier export — is treated as a full export). Already-exported messages are **not** re-exported, **except** that messages marked `mediaStatus: "skipped"` (from a run with "Include media" off) get their media re-downloaded when "Include media" is ticked — previously-downloaded media is never re-downloaded, and failed (`"expired"`) media is not retried.

Notes:

- Media is downloaded from WhatsApp at export time, so a linked phone is required.
- WhatsApp only serves media for a limited retention window — very old media may fail and is recorded as `status: "expired"` in the JSON/manifest instead of aborting the export.
- "Include media" can be turned off to export messages only (no download needed).
- **Date range** — the From/To fields in the dialog (optional, interpreted as UTC day boundaries) restrict both the local export and the Firebase upload to messages in that window. Per-run filter: `chat.json` stays cumulative, so previously exported messages are kept. When a bound is left empty, it defaults to the chat's first (From) / latest (To) message, and the resolved bounds are recorded in `chat.json`/`manifest.json` as `range`.
- **Offline mode** — with no WhatsApp connection, exports/uploads operate on **previously exported data only**: no new messages are pulled in and no media downloads are attempted (the "Include media" option is disabled). A chat that was never exported can't be exported offline — the server returns a clear error and creates no folder. New chats/messages require a connection.

### Firebase upload

When `FIREBASE_SERVICE_ACCOUNT_PATH` is set, the Export dialog shows a **Upload to Firebase** project dropdown (populated from the `projects` collection). Selecting a project uploads each exported chat after the local export finishes:

- Only **text / image / video** messages are uploaded (other types stay local-only).
- Media files go to Storage at `updates/<chatId>/<messageId>.<ext>`; message metadata goes to Firestore `update_info` as docs with random-UUID ids (`type`, `chatId`, `messageId`, `projectId`, `text`, `createdAt`, `senderName: null`; media docs also `storagePath`, `fileName`, `fileSize`, `mimeType`, `url`).
- **Dedup:** messages already present in `update_info` for the same `(chatId, messageId)` are skipped (counted in `upload.skipped`) — re-running an upload is idempotent.
- Media is only uploaded for messages whose local download succeeded (`media.status === "downloaded"`).

The service-account JSON is gitignored (`reportbuilder-180eb-*.json`).

## LLM Chat

The **LLM Chat** tab (next to Chat, in the sidebar) lets you talk to an LLM to sort a group chat's messages by project. It calls `LLM_API_URL` (default: OpenCode Go, model `glm-5.3-flash`; set `LLM_API_KEY_GO`):

1. Pick a starred chat from the dropdown — its messages are injected as context.
2. Chat with the LLM (e.g. *"sort the messages by project"*). Its replies are shown in chat-bubbles.
3. When the LLM returns categorizations, the server writes **ids files** to `data/sorted/` (format `@project <id>`, `@chat <jid>`, then one message ID per line — the same format `npm run upload-messages` consumes).
4. The **Sorted** sub-tab shows the categorized messages in the same chat-bubble reading format, grouped per sorted file.
5. **Upload to Firebase** reads every file in `data/sorted/`, resolves each message ID against the chat's export folder, and uploads to `update_info` (idempotent — re-running skips already-uploaded messages).

`LLM_API_KEY_GO` is required (or `LLM_API_KEY` when pointing `LLM_API_URL` back at Zen); set it in `server/.env`. History is in-memory only and reset with the **Clear** button or a server restart.

## Notes / warnings

- **Unofficial.** Baileys is not affiliated with WhatsApp. Using third-party clients risks account restrictions. Use it read-only with your own account.
- **Privacy.** Your credentials and message data live under `data/` — never commit them (already gitignored). The Signal keys inside `data/auth/` should be treated like a private key. In-memory data is lost on restart unless exported to `data/exports/` or starred via `data/starred.json`.
- Full history sync of a large account can take a while on first connect; the UI shows a progress bar and the log panel shows per-chunk stats.
