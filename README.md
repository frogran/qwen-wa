# Qwen-WA

A local, privacy-first WhatsApp AI assistant for macOS (Apple Silicon).

Qwen-WA reads your WhatsApp conversations and surfaces AI-generated reply suggestions — entirely on your device, with no data leaving your machine. It uses [Qwen3.5-9B](https://huggingface.co/mlx-community/Qwen3.5-9B-4bit) quantised to 4-bit via [MLX](https://github.com/ml-explore/mlx), making it fast and practical on M-series Macs with 16 GB+ RAM.

---

## Features

| Feature | Details |
|---|---|
| **Live reply suggestions** | 3 AI suggestions appear for every new message — incoming *and* outgoing |
| **Always-on suggestions** | When you sent the last message, suggestions shift to "what to say next to continue the conversation" |
| **↺ Regenerate** | On-demand button to refresh suggestions at any time |
| **Per-chat analytics dashboard** | Full-history stats (message counts, avg lengths, response times, peak hours/days) plus LLM qualitative summary (relationship, topics, tone, insights) |
| **Contact memory** | Automatically learns each contact's writing style, key facts, and recent topics |
| **Your user profile** | Builds a persistent profile of *your* writing style, personal facts, and conversation themes from your outgoing messages |
| **Hebrew + English support** | Detects language per message; Hebrew rendered RTL; mixed-language chats handled gracefully |
| **Local Qwen chat** | Standalone chat UI at `/local-chat` — talk directly to the local model |
| **Chat selection** | Pick up to 5 WhatsApp chats to monitor; others are ignored |
| **Scheduled messages** | Schedule any suggestion to send later via the bridge — Israel-time picker with preset times (9 AM / 12 PM / 6 PM), UTC-safe storage, auto-send every 30 s, cancel from the chat panel |
| **Persistent memory** | Everything stored in a local SQLite database — restarts pick up where you left off |

---

## Requirements

| Dependency | Version |
|---|---|
| macOS | Ventura 13+ (Apple Silicon recommended) |
| RAM | 16 GB minimum, 24 GB recommended |
| Python | 3.11+ |
| Node.js | 18+ |
| npm | 9+ |

Python packages (`pip install`): `fastapi uvicorn aiosqlite httpx pydantic langdetect mlx-lm`

Node packages are installed automatically by `start.sh` on first run.

---

## Setup

### 1. Clone the repo

```bash
git clone https://github.com/<your-username>/qwen-wa.git
cd qwen-wa
```

### 2. Configure your `.env`

Copy the example and edit:

```bash
cp .env.example .env   # or edit .env directly
```

Key variables:

```dotenv
USER_NAME=Alice          # Your first name — used in AI prompts
MODEL_NAME=mlx-community/Qwen3.5-9B-4bit   # MLX model to load
MAX_SELECTED_CHATS=5     # Max chats to monitor simultaneously
```

> The model is downloaded automatically from Hugging Face on first run (~5 GB).

### 3. Launch

```bash
./start.sh
```

This script:
1. Installs Node dependencies for the bridge and frontend (first run only)
2. Builds the Next.js frontend (first run only)
3. Starts the WhatsApp bridge on port **3001**
4. Starts the FastAPI backend on port **8000**
5. Starts the Next.js frontend on port **3000**
6. Opens `http://localhost:3000` in your browser

### 4. Authenticate WhatsApp

On first run, a QR code prints in the terminal.

Open WhatsApp on your phone → **⋮ Menu → Linked Devices → Link a Device** → scan the QR.

The session is saved to disk (`data/.wwebjs_auth/`) so you only need to do this once.

---

## Usage Walkthrough

### Selecting chats to monitor

Qwen-WA does **not** process every conversation — you choose which ones to activate.

1. Open `http://localhost:3000`
2. Click **"Select Chats"** on the home screen
3. Pick up to 5 chats from the list of your recent WhatsApp conversations
4. Click a chat name to select it (green checkmark = selected)

Once selected, the system immediately:
- Fetches the recent message history to bootstrap the contact's profile
- Starts a background **full-history analysis** (see Analytics Dashboard below)
- Begins generating suggestions for new messages

To deselect a chat, click it again.

### Viewing suggestions

Open any selected chat by clicking it in the sidebar.

- **Suggestions appear at the bottom** of the chat view automatically after every new message (in *or* out)
- When the last message was **sent by you**, the suggestions shift to "what to say next" continuations
- Click any suggestion card to **copy it to clipboard**, then paste into WhatsApp
- Click **🕐 Send Later** on any suggestion card to open the scheduler — pick an Israel-time preset or a custom datetime, confirm, and the backend will send it automatically
- Hit **↺ Regenerate** at any time to get a fresh set of 3 suggestions

### Contact profile & memory

Click **Profile** (top-right of the chat header) to open the side panel:

- **Contact tab** — the AI's model of the other person: their writing style, relationship type, key facts, and recent topics. Updates automatically every 5 messages.
- **About Me tab** — your own profile: how you write, personal facts the AI has inferred from your outgoing messages, and your common conversation themes.

### Analytics Dashboard (📊 tab)

Click **Profile → 📊 Analytics** to open the per-chat analytics panel.

**Quantitative stats** (computed from full message history):
- Total / my / their message counts with percentages
- Average message length (yours vs theirs)
- Median response time (how long you typically take to reply)
- First message date

**Peak activity charts** (CSS bar charts, no external libraries):
- Peak hours of day (0–23)
- Peak days of week (Mon–Sun)

**Qualitative AI analysis** (LLM-generated from a 300-message sample):
- Relationship summary — 2–3 sentences describing the dynamic
- Main topics — tag cloud of recurring subjects
- Communication tone — one-line characterisation
- Key insights — bulleted observations

**Running / re-running analysis:**
- Analysis starts automatically when you select a chat
- Click **Re-analyze ↺** to refresh the analysis at any time
- The `analysis_started` / `analysis_ready` WebSocket events drive a live spinner → populated dashboard flow
- New messages automatically increment the counters (no LLM re-run needed)

### Scheduled messages

Any suggestion can be scheduled to send later without leaving the app.

1. Click **🕐 Send Later** on a suggestion card — the inline scheduler expands
2. Choose a preset (9 AM / 12 PM / 6 PM Israel time, tomorrow) or pick a custom Israel-time datetime
3. The picker shows your local timezone equivalent so there's no mental conversion
4. Click **Confirm Schedule** — the backend stores the message as `pending`

**How it works under the hood:**
- The FastAPI scheduler loop (`_scheduler_loop`) polls every 30 seconds
- Due messages are sent via `POST /send` on the bridge, then marked `sent`
- `scheduled_sent` / `scheduled_failed` WebSocket events refresh the chat panel in real time
- Pending scheduled messages for the active chat are shown in an **orange panel** below the suggestions — click **Cancel** to remove one

**API endpoints:**

| Method | Path | Description |
|---|---|---|
| `POST` | `/schedule` | Create a scheduled message |
| `GET` | `/schedule?contact_id=…&status=pending` | List pending messages |
| `DELETE` | `/schedule/{id}` | Cancel a pending message |

### Local Qwen chat

Visit `http://localhost:3000/local-chat` for a standalone chat interface directly with the Qwen model — useful for testing prompts or asking questions without any WhatsApp context.

Supports a **Thinking** toggle that enables extended chain-of-thought reasoning (slower but more thorough).

---

## Architecture

```
┌────────────────────┐      WebSocket / REST      ┌────────────────────┐
│   Next.js 14       │ ◄──────────────────────────►│  FastAPI + MLX     │
│   localhost:3000   │                             │  localhost:8000    │
└────────────────────┘                             └────────┬───────────┘
                                                            │ HTTP
                                                   ┌────────▼───────────┐
                                                   │ whatsapp-web.js    │
                                                   │ localhost:3001      │
                                                   └────────────────────┘
```

| Component | Technology | Purpose |
|---|---|---|
| **Bridge** | Node.js + whatsapp-web.js | WhatsApp session; forwards messages to backend; serves chat history REST API |
| **Backend** | Python + FastAPI + mlx-lm | Inference, memory, analytics, WebSocket push |
| **Frontend** | Next.js 14 + TypeScript + Tailwind | Chat UI, suggestion cards, profile panels, analytics dashboard |
| **Database** | SQLite (`data/memory.db`) | Messages, contacts, user profile, selected chats, chat analysis, scheduled messages |
| **Model** | `mlx-community/Qwen3.5-9B-4bit` | All LLM inference runs locally via MLX |

### Data flow (incoming message)

```
WhatsApp → bridge → POST /webhook → save to DB
                                  → detect language
                                  → generate 3 suggestions (LLM)
                                  → broadcast via WebSocket
                                  → update incremental analysis counters
                                  → (every 5 msgs) re-extract contact style
                                  → (every 10 out-msgs) re-extract user profile
```

### Key files

```
qwen-wa/
├── start.sh                    # One-command launcher
├── stop.sh                     # Kill all three processes
├── .env                        # Configuration (not committed)
├── bridge/
│   └── index.js                # WhatsApp bridge + REST API
├── backend/
│   ├── main.py                 # FastAPI routes, WebSocket, orchestration
│   ├── llm.py                  # MLX inference wrapper
│   ├── db.py                   # SQLite CRUD (aiosqlite)
│   ├── memory.py               # Language detection, style extraction, user profile
│   ├── suggestions.py          # Prompt builder + 3-suggestion generator
│   ├── analysis.py             # Full-history analytics + incremental updates
│   └── models.py               # Pydantic request models
└── frontend/
    ├── app/
    │   ├── page.tsx            # Home / chat picker
    │   ├── chat/[id]/page.tsx  # Chat view (suggestions + tabs)
    │   └── local-chat/page.tsx # Standalone Qwen chat UI
    ├── components/
    │   ├── ChatDashboard.tsx      # Analytics panel
    │   ├── ChatList.tsx           # Sidebar chat list
    │   ├── MessageBubble.tsx      # RTL-aware message bubble
    │   ├── SuggestionCard.tsx     # Suggestion card with Copy + Send Later scheduler
    │   ├── ScheduledMessages.tsx  # Pending scheduled messages panel (cancel / WS refresh)
    │   ├── ContactProfile.tsx     # Contact memory panel
    │   └── UserMemoryPanel.tsx    # Your user profile panel
    └── lib/
        ├── api.ts              # Typed API client
        └── websocket.ts        # Auto-reconnecting WS singleton
```

---

## Stopping the app

```bash
./stop.sh
```

Or press `Ctrl+C` in the terminal running `start.sh`.

---

## Troubleshooting

**QR code doesn't appear / WhatsApp won't connect**
- Make sure `data/.wwebjs_auth/` is not corrupted. Delete it and restart to re-authenticate.
- Puppeteer requires Chrome — `start.sh` uses the bundled Chromium.

**"LLM not ready" in the status bar**
- The model downloads and loads in the background. For a 9B 4-bit model this takes 30–90 seconds on first run.
- Watch the backend log for `✅ Model loaded`.

**Suggestions say "I'll get back to you shortly!" for every message**
- The LLM hasn't finished loading yet. Wait for `llm_ready: true` in the status bar.

**Analysis stays in "Analyzing…" forever**
- Check the backend log for errors. Long chats (thousands of messages) can take several minutes to fetch from WhatsApp.
- The bridge `/full-messages/:chatId` endpoint has a 120-second timeout.

**Hebrew text appears LTR**
- Ensure `language_pref` for the contact is set to `he` or `mixed`. This happens automatically after a few messages are detected as Hebrew.

---

## Privacy

- **No data leaves your device.** The LLM runs entirely via MLX on your local GPU/CPU.
- WhatsApp messages are stored in `data/memory.db` (SQLite, local only).
- The WhatsApp session token is stored in `data/.wwebjs_auth/` (local only).
- Neither `data/` nor `.env` is committed to git (see `.gitignore`).

---

## License

MIT
