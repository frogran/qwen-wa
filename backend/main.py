"""
FastAPI backend for Qwen-WA.
Handles:
- /health
- /chats  (proxied from bridge)
- /messages/{contact_id}
- /contacts/{contact_id}
- /webhook  (called by bridge on new message)
- /ws  (WebSocket for frontend real-time updates)
"""

import asyncio
import json
import logging
import os
import threading
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Set

import httpx
from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

import db
import llm
import memory
import suggestions as sug
import analysis
from models import WebhookPayload

# ── Logging ───────────────────────────────────────────────────────────────────
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)
logger = logging.getLogger(__name__)

# ── Config ────────────────────────────────────────────────────────────────────
BRIDGE_URL = os.getenv("BRIDGE_URL", "http://localhost:3001")
MODEL_NAME = os.getenv("MODEL_NAME", "mlx-community/Qwen3.5-9B-4bit")
MAX_SELECTED = int(os.getenv("MAX_SELECTED_CHATS", "5"))

# ── WebSocket connection manager ──────────────────────────────────────────────
class ConnectionManager:
    def __init__(self):
        self.active: Set[WebSocket] = set()

    async def connect(self, ws: WebSocket):
        await ws.accept()
        self.active.add(ws)
        logger.info(f"WebSocket connected ({len(self.active)} total)")

    def disconnect(self, ws: WebSocket):
        self.active.discard(ws)
        logger.info(f"WebSocket disconnected ({len(self.active)} remaining)")

    async def broadcast(self, event: str, data: dict):
        msg = json.dumps({"event": event, "data": data})
        dead = set()
        for ws in list(self.active):
            try:
                await ws.send_text(msg)
            except Exception:
                dead.add(ws)
        for ws in dead:
            self.active.discard(ws)


manager = ConnectionManager()

# ── Lifespan ──────────────────────────────────────────────────────────────────
async def _scheduler_loop() -> None:
    """Check every 30 s for scheduled messages that are due and send them."""
    while True:
        try:
            due = await db.get_due_scheduled_messages()
            for msg in due:
                await _send_scheduled(msg)
        except Exception as e:
            logger.error(f"Scheduler error: {e}")
        await asyncio.sleep(30)


async def _send_scheduled(msg: dict) -> None:
    msg_id = msg["id"]
    contact_id = msg["contact_id"]
    body = msg["body"]
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            r = await client.post(
                f"{BRIDGE_URL}/send",
                json={"contact_id": contact_id, "body": body},
            )
            r.raise_for_status()
        sent_at = datetime.now(timezone.utc).isoformat()
        await db.update_scheduled_message_status(msg_id, "sent", sent_at)
        logger.info(f"Scheduled message {msg_id} sent to {contact_id}")
        await manager.broadcast(
            "scheduled_sent",
            {"id": msg_id, "contact_id": contact_id},
        )
    except Exception as e:
        logger.error(f"Failed to send scheduled message {msg_id}: {e}")
        await db.update_scheduled_message_status(msg_id, "failed")
        await manager.broadcast(
            "scheduled_failed",
            {"id": msg_id, "contact_id": contact_id, "error": str(e)},
        )


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup
    await db.init_db()
    logger.info("Database initialised")

    # Load LLM in background thread (don't block startup)
    thread = threading.Thread(
        target=llm.load_model,
        kwargs={"model_name": MODEL_NAME},
        daemon=True,
        name="llm-loader",
    )
    thread.start()
    logger.info("LLM loading started in background thread")

    # Start scheduled message dispatcher
    asyncio.create_task(_scheduler_loop())
    logger.info("Scheduler loop started")

    yield
    # Shutdown — nothing special needed


app = FastAPI(title="Qwen-WA Backend", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://127.0.0.1:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ── Routes ────────────────────────────────────────────────────────────────────

@app.get("/health")
async def health():
    bridge_ok = False
    try:
        async with httpx.AsyncClient(timeout=2) as client:
            r = await client.get(f"{BRIDGE_URL}/health")
            bridge_ok = r.status_code == 200
    except Exception:
        pass

    return {
        "status": "ok",
        "llm_ready": llm.is_ready(),
        "llm_loading": llm.is_loading(),
        "bridge_connected": bridge_ok,
    }


@app.get("/chats")
async def get_chats():
    """Proxy to bridge: returns list of last 50 non-group chats."""
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            r = await client.get(f"{BRIDGE_URL}/chats")
            r.raise_for_status()
            return r.json()
    except httpx.HTTPStatusError as e:
        raise HTTPException(status_code=e.response.status_code, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=503, detail=f"Bridge unavailable: {e}")


@app.get("/messages/{contact_id:path}")
async def get_messages(contact_id: str, limit: int = 50):
    """Return stored messages for a contact from local DB."""
    msgs = await db.get_messages(contact_id, limit=limit)
    return msgs


@app.get("/contacts")
async def list_contacts():
    contacts = await db.get_all_contacts()
    return [memory.parse_profile(c) for c in contacts]


@app.get("/contacts/{contact_id:path}")
async def get_contact(contact_id: str):
    row = await db.get_contact(contact_id)
    if not row:
        raise HTTPException(status_code=404, detail="Contact not found")
    return memory.parse_profile(row)


@app.post("/contacts/{contact_id:path}")
async def update_contact(contact_id: str, data: dict):
    """Partial update for contact profile fields."""
    await db.update_contact_profile(
        contact_id,
        relationship=data.get("relationship"),
        language_pref=data.get("language_pref"),
        writing_style=data.get("writing_style"),
        key_facts=data.get("key_facts"),
        recent_topics=data.get("recent_topics"),
    )
    row = await db.get_contact(contact_id)
    return memory.parse_profile(row)


@app.post("/webhook")
async def webhook(payload: WebhookPayload):
    """
    Called by the bridge on every new message (in or out).
    1. Filter: only process selected chats
    2. Detect language
    3. Save to DB
    4. If incoming: generate suggestions and push via WebSocket
    5. Trigger profile updates if needed
    """
    # Only process messages from selected chats
    if not await db.is_chat_selected(payload.contact_id):
        return {"status": "ignored", "reason": "not_selected"}

    lang = memory.detect_language(payload.body)

    # Ensure contact exists
    await db.upsert_contact(payload.contact_id, payload.contact_name)

    # Save message
    msg_id = await db.save_message(
        contact_id=payload.contact_id,
        direction=payload.direction,
        body=payload.body,
        timestamp=payload.timestamp,
        language=lang,
    )

    # Broadcast new message event to frontend
    await manager.broadcast(
        "new_message",
        {
            "id": msg_id,
            "contact_id": payload.contact_id,
            "contact_name": payload.contact_name,
            "body": payload.body,
            "timestamp": payload.timestamp,
            "direction": payload.direction,
            "language": lang,
        },
    )

    # Check if this is the first incoming message from this contact (for bootstrap)
    if payload.direction == "in":
        count = await db.count_messages(payload.contact_id, direction="in")
        if count == 1:
            asyncio.create_task(
                _bootstrap_from_bridge(payload.contact_id, payload.contact_name)
            )
        asyncio.create_task(
            memory.maybe_update_profile(payload.contact_id, payload.contact_name)
        )
        asyncio.create_task(memory.maybe_update_user_profile())

    # Always generate suggestions (for both in and out messages)
    asyncio.create_task(
        _generate_and_push(
            contact_id=payload.contact_id,
            contact_name=payload.contact_name,
            body=payload.body,
            msg_id=msg_id,
            lang=lang,
            last_direction=payload.direction,
        )
    )

    # Update incremental analysis counters
    asyncio.create_task(
        analysis.update_analysis_incremental(
            payload.contact_id,
            {
                "direction": payload.direction,
                "body": payload.body,
                "timestamp": payload.timestamp,
            },
        )
    )

    return {"status": "ok", "message_id": msg_id}


async def _generate_and_push(
    contact_id: str,
    contact_name: str,
    body: str,
    msg_id: int,
    lang: str,
    last_direction: str = "in",
) -> None:
    """Background task: generate suggestions and push to WebSocket clients."""
    try:
        # If LLM is still loading, wait up to 60s
        for _ in range(60):
            if llm.is_ready():
                break
            await asyncio.sleep(1)

        result = await sug.generate_suggestions(
            contact_id=contact_id,
            contact_name=contact_name,
            incoming_message=body,
            message_id=msg_id,
            language=lang,
            last_direction=last_direction,
        )

        await manager.broadcast(
            "suggestions_ready",
            {
                "contact_id": contact_id,
                "message_id": msg_id,
                "suggestions": result,
                "language": lang,
                "last_direction": last_direction,
            },
        )
    except Exception as e:
        logger.error(f"Error generating suggestions: {e}")
        await manager.broadcast(
            "suggestions_error",
            {"contact_id": contact_id, "message_id": msg_id, "error": str(e)},
        )


async def _bootstrap_from_bridge(contact_id: str, contact_name: str) -> None:
    """Fetch history from bridge and bootstrap contact profile."""
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            r = await client.get(
                f"{BRIDGE_URL}/messages/{contact_id}",
                params={"limit": 50},
            )
            if r.status_code != 200:
                return
            bridge_messages = r.json()

        # Save each message to DB (skip if already present)
        for msg in bridge_messages:
            try:
                lang = memory.detect_language(msg.get("body", ""))
                await db.save_message(
                    contact_id=contact_id,
                    direction=msg.get("direction", "in"),
                    body=msg.get("body", ""),
                    timestamp=msg.get("timestamp", ""),
                    language=lang,
                )
            except Exception:
                pass  # May already exist

        messages = await db.get_messages(contact_id, limit=50)
        await memory.bootstrap_contact(contact_id, contact_name, messages)

        # Seed user profile from fresh OUT messages across all selected chats
        selected = await db.get_selected_chats()
        selected_ids = [c["chat_id"] for c in selected]
        if selected_ids:
            await memory.extract_user_profile(selected_ids)

        await manager.broadcast(
            "profile_updated",
            {"contact_id": contact_id, "contact_name": contact_name},
        )
    except Exception as e:
        logger.warning(f"Bootstrap from bridge failed for {contact_id}: {e}")


# ── Local chat (streaming) ────────────────────────────────────────────────────

@app.post("/chat")
async def chat(data: dict):
    """
    Streaming chat with the local Qwen model.
    Body: { "messages": [{"role": "user"|"assistant"|"system", "content": "..."}],
            "thinking": false }
    Returns: text/event-stream SSE chunks.
    """
    messages = data.get("messages", [])
    thinking = bool(data.get("thinking", False))

    if not messages:
        raise HTTPException(status_code=400, detail="messages required")
    if not llm.is_ready():
        raise HTTPException(status_code=503, detail="LLM not ready yet")

    def _generate():
        try:
            for chunk in llm.stream_generate(
                messages,
                max_tokens=2048,
                temperature=0.7,
                thinking=thinking,
            ):
                # SSE format
                yield f"data: {json.dumps({'text': chunk})}\n\n"
        except Exception as e:
            yield f"data: {json.dumps({'error': str(e)})}\n\n"
        yield "data: [DONE]\n\n"

    return StreamingResponse(
        _generate(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )


# ── Selected chats routes ─────────────────────────────────────────────────────

@app.get("/selected-chats")
async def get_selected_chats():
    """Return the list of manually selected chats."""
    return await db.get_selected_chats()


@app.post("/selected-chats")
async def add_selected_chat(data: dict):
    """Add a chat to the selected set (max MAX_SELECTED)."""
    chat_id = data.get("chat_id")
    chat_name = data.get("chat_name", "")
    if not chat_id:
        raise HTTPException(status_code=400, detail="chat_id required")

    count = await db.count_selected_chats()
    if count >= MAX_SELECTED and not await db.is_chat_selected(chat_id):
        raise HTTPException(
            status_code=400,
            detail=f"Maximum {MAX_SELECTED} chats already selected",
        )

    await db.add_selected_chat(chat_id, chat_name)

    # Bootstrap this chat in the background
    asyncio.create_task(_bootstrap_from_bridge(chat_id, chat_name))
    # Trigger full analysis
    asyncio.create_task(_run_analysis_and_notify(chat_id, chat_name))

    await manager.broadcast(
        "chat_selected",
        {"chat_id": chat_id, "chat_name": chat_name},
    )
    return {"status": "ok", "chat_id": chat_id}


@app.delete("/selected-chats/{chat_id:path}")
async def remove_selected_chat(chat_id: str):
    """Remove a chat from the selected set."""
    await db.remove_selected_chat(chat_id)
    await manager.broadcast(
        "chat_deselected",
        {"chat_id": chat_id},
    )
    return {"status": "ok", "chat_id": chat_id}


# ── User profile route ────────────────────────────────────────────────────────

@app.get("/user-profile")
async def get_user_profile():
    """Return the shared user profile."""
    row = await db.get_user_profile()
    return memory.parse_user_profile(row) or {}


# ── On-demand suggestions route ───────────────────────────────────────────────

@app.get("/suggestions/{contact_id:path}")
async def get_suggestions_on_demand(contact_id: str):
    """Generate suggestions on demand using the last stored message."""
    msgs = await db.get_messages(contact_id, limit=5)
    if not msgs:
        raise HTTPException(status_code=404, detail="No messages found for contact")

    last_msg = msgs[-1]
    contact = await db.get_contact(contact_id)
    contact_name = (contact.get("name") or contact_id) if contact else contact_id
    lang = last_msg.get("language") or "en"
    last_direction = last_msg.get("direction", "in")

    if not llm.is_ready():
        raise HTTPException(status_code=503, detail="LLM not ready yet")

    result = await sug.generate_suggestions(
        contact_id=contact_id,
        contact_name=contact_name,
        incoming_message=last_msg.get("body", ""),
        message_id=last_msg.get("id", 0),
        language=lang,
        last_direction=last_direction,
    )
    return {"suggestions": result, "language": lang, "last_direction": last_direction}


# ── Chat analysis routes ───────────────────────────────────────────────────────

@app.get("/analysis/{chat_id:path}")
async def get_analysis(chat_id: str):
    """Return stored chat analysis, or 404 if not analyzed yet."""
    row = await db.get_chat_analysis(chat_id)
    if not row:
        raise HTTPException(status_code=404, detail="Analysis not found")
    return row


@app.post("/analysis/{chat_id:path}")
async def trigger_analysis(chat_id: str, data: dict = {}):
    """Trigger full analysis for a chat in the background."""
    chat_row = await db.get_selected_chats()
    chat_name = next(
        (c["chat_name"] for c in chat_row if c["chat_id"] == chat_id), chat_id
    )
    asyncio.create_task(_run_analysis_and_notify(chat_id, chat_name))
    await manager.broadcast("analysis_started", {"chat_id": chat_id})
    return {"status": "started", "chat_id": chat_id}


async def _run_analysis_and_notify(chat_id: str, chat_name: str) -> None:
    """Background task: run full analysis and broadcast completion."""
    await manager.broadcast("analysis_started", {"chat_id": chat_id})
    try:
        await analysis.run_full_analysis(chat_id, chat_name)
        await manager.broadcast("analysis_ready", {"chat_id": chat_id})
        logger.info(f"Analysis complete for {chat_name}")
    except Exception as e:
        logger.error(f"Analysis failed for {chat_id}: {e}")
        await manager.broadcast(
            "analysis_error", {"chat_id": chat_id, "error": str(e)}
        )


# ── Scheduled messages routes ─────────────────────────────────────────────────

@app.post("/schedule")
async def create_schedule(data: dict):
    """
    Schedule a message to be sent at a specific time.
    Body: { "contact_id": "...", "body": "...", "scheduled_at": "<UTC ISO8601>" }
    """
    contact_id = data.get("contact_id")
    body = data.get("body")
    scheduled_at = data.get("scheduled_at")

    if not contact_id or not body or not scheduled_at:
        raise HTTPException(status_code=400, detail="contact_id, body, scheduled_at required")

    # Validate it's a future time
    try:
        send_time = datetime.fromisoformat(scheduled_at.replace("Z", "+00:00"))
        if send_time.tzinfo is None:
            send_time = send_time.replace(tzinfo=timezone.utc)
        if send_time <= datetime.now(timezone.utc):
            raise HTTPException(status_code=400, detail="scheduled_at must be in the future")
        # Normalise to UTC string for SQLite
        scheduled_at_utc = send_time.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
    except ValueError as e:
        raise HTTPException(status_code=400, detail=f"Invalid scheduled_at: {e}")

    msg_id = await db.create_scheduled_message(contact_id, body, scheduled_at_utc)
    return {"status": "scheduled", "id": msg_id, "scheduled_at": scheduled_at_utc}


@app.get("/schedule")
async def list_schedule(contact_id: str = None, status: str = None):
    """List scheduled messages, optionally filtered by contact_id and/or status."""
    return await db.get_scheduled_messages(contact_id=contact_id, status=status)


@app.delete("/schedule/{msg_id}")
async def cancel_schedule(msg_id: int):
    """Cancel a pending scheduled message."""
    messages = await db.get_scheduled_messages()
    found = next((m for m in messages if m["id"] == msg_id), None)
    if not found:
        raise HTTPException(status_code=404, detail="Scheduled message not found")
    if found["status"] != "pending":
        raise HTTPException(status_code=400, detail=f"Cannot cancel message with status '{found['status']}'")
    await db.update_scheduled_message_status(msg_id, "cancelled")
    return {"status": "cancelled", "id": msg_id}


# ── WebSocket endpoint ────────────────────────────────────────────────────────

@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket):
    await manager.connect(ws)
    # Send initial status
    await ws.send_text(json.dumps({
        "event": "status",
        "data": {
            "llm_ready": llm.is_ready(),
            "llm_loading": llm.is_loading(),
        },
    }))
    try:
        while True:
            # Keep connection alive; handle ping/pong
            data = await ws.receive_text()
            if data == "ping":
                await ws.send_text("pong")
    except WebSocketDisconnect:
        manager.disconnect(ws)
    except Exception as e:
        logger.warning(f"WebSocket error: {e}")
        manager.disconnect(ws)
