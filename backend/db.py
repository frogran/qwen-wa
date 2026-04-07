"""
SQLite database layer using aiosqlite.
Auto-creates the schema on startup.
"""

import json
import logging
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional, List, Dict, Any

import aiosqlite

logger = logging.getLogger(__name__)

DB_PATH = Path(__file__).parent.parent / "data" / "memory.db"

SCHEMA = """
CREATE TABLE IF NOT EXISTS scheduled_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contact_id TEXT NOT NULL,
  body TEXT NOT NULL,
  scheduled_at TEXT NOT NULL,
  status TEXT DEFAULT 'pending',
  created_at TEXT NOT NULL,
  sent_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_scheduled_status ON scheduled_messages(status, scheduled_at);

CREATE TABLE IF NOT EXISTS contacts (
  id TEXT PRIMARY KEY,
  name TEXT,
  relationship TEXT DEFAULT 'acquaintance',
  language_pref TEXT DEFAULT 'en',
  writing_style TEXT DEFAULT '{}',
  key_facts TEXT DEFAULT '[]',
  recent_topics TEXT DEFAULT '[]',
  last_updated TEXT
);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contact_id TEXT NOT NULL,
  direction TEXT NOT NULL,
  body TEXT NOT NULL,
  timestamp TEXT NOT NULL,
  language TEXT,
  FOREIGN KEY (contact_id) REFERENCES contacts(id)
);

CREATE TABLE IF NOT EXISTS suggestions_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id INTEGER,
  suggestions TEXT,
  created_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_messages_contact ON messages(contact_id);
CREATE INDEX IF NOT EXISTS idx_messages_timestamp ON messages(timestamp);

CREATE TABLE IF NOT EXISTS selected_chats (
  chat_id TEXT PRIMARY KEY,
  chat_name TEXT,
  selected_at TEXT
);

CREATE TABLE IF NOT EXISTS chat_analysis (
  chat_id TEXT PRIMARY KEY,
  total_messages INTEGER DEFAULT 0,
  my_messages INTEGER DEFAULT 0,
  their_messages INTEGER DEFAULT 0,
  avg_my_length REAL DEFAULT 0,
  avg_their_length REAL DEFAULT 0,
  avg_response_time_sec REAL DEFAULT 0,
  peak_hours TEXT DEFAULT '{}',
  peak_days TEXT DEFAULT '{}',
  first_message_at TEXT,
  last_message_at TEXT,
  relationship_summary TEXT,
  main_topics TEXT DEFAULT '[]',
  communication_tone TEXT,
  key_insights TEXT DEFAULT '[]',
  analysis_version INTEGER DEFAULT 0,
  last_analyzed TEXT
);

-- Single row: id always = 1
CREATE TABLE IF NOT EXISTS user_profile (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  name TEXT,
  writing_style TEXT DEFAULT '{}',
  about_me TEXT DEFAULT '[]',
  conversation_themes TEXT DEFAULT '[]',
  total_messages_analyzed INTEGER DEFAULT 0,
  last_updated TEXT
);
"""

MAX_MESSAGES_PER_CONTACT = 200


async def init_db() -> None:
    """Create database and tables if they don't exist."""
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    async with aiosqlite.connect(DB_PATH) as db:
        await db.executescript(SCHEMA)
        await db.commit()
    logger.info(f"Database ready at {DB_PATH}")


@asynccontextmanager
async def get_db():
    """Async context manager for a database connection."""
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        yield db


# ── Contact queries ───────────────────────────────────────────────────────────

async def upsert_contact(contact_id: str, name: str) -> None:
    """Insert contact if not exists, update name if provided."""
    async with get_db() as db:
        await db.execute(
            """
            INSERT INTO contacts (id, name, last_updated)
            VALUES (?, ?, datetime('now'))
            ON CONFLICT(id) DO UPDATE SET
                name = COALESCE(excluded.name, contacts.name),
                last_updated = datetime('now')
            """,
            (contact_id, name),
        )
        await db.commit()


async def get_contact(contact_id: str) -> Optional[Dict[str, Any]]:
    async with get_db() as db:
        async with db.execute(
            "SELECT * FROM contacts WHERE id = ?", (contact_id,)
        ) as cursor:
            row = await cursor.fetchone()
            return dict(row) if row else None


async def get_all_contacts() -> List[Dict[str, Any]]:
    async with get_db() as db:
        async with db.execute(
            "SELECT * FROM contacts ORDER BY last_updated DESC"
        ) as cursor:
            rows = await cursor.fetchall()
            return [dict(r) for r in rows]


async def update_contact_profile(
    contact_id: str,
    *,
    relationship: Optional[str] = None,
    language_pref: Optional[str] = None,
    writing_style: Optional[dict] = None,
    key_facts: Optional[list] = None,
    recent_topics: Optional[list] = None,
) -> None:
    fields, values = [], []
    if relationship is not None:
        fields.append("relationship = ?")
        values.append(relationship)
    if language_pref is not None:
        fields.append("language_pref = ?")
        values.append(language_pref)
    if writing_style is not None:
        fields.append("writing_style = ?")
        values.append(json.dumps(writing_style))
    if key_facts is not None:
        fields.append("key_facts = ?")
        values.append(json.dumps(key_facts))
    if recent_topics is not None:
        fields.append("recent_topics = ?")
        values.append(json.dumps(recent_topics))
    if not fields:
        return

    fields.append("last_updated = datetime('now')")
    values.append(contact_id)

    async with get_db() as db:
        await db.execute(
            f"UPDATE contacts SET {', '.join(fields)} WHERE id = ?", values
        )
        await db.commit()


# ── Message queries ───────────────────────────────────────────────────────────

async def save_message(
    contact_id: str,
    direction: str,
    body: str,
    timestamp: str,
    language: Optional[str] = None,
) -> int:
    async with get_db() as db:
        cursor = await db.execute(
            """
            INSERT INTO messages (contact_id, direction, body, timestamp, language)
            VALUES (?, ?, ?, ?, ?)
            """,
            (contact_id, direction, body, timestamp, language),
        )
        msg_id = cursor.lastrowid
        await db.commit()

        # Prune old messages to keep rolling window
        await db.execute(
            """
            DELETE FROM messages
            WHERE contact_id = ?
              AND id NOT IN (
                SELECT id FROM messages
                WHERE contact_id = ?
                ORDER BY id DESC
                LIMIT ?
              )
            """,
            (contact_id, contact_id, MAX_MESSAGES_PER_CONTACT),
        )
        await db.commit()
        return msg_id


async def get_messages(
    contact_id: str, limit: int = 20
) -> List[Dict[str, Any]]:
    async with get_db() as db:
        async with db.execute(
            """
            SELECT * FROM messages
            WHERE contact_id = ?
            ORDER BY timestamp DESC
            LIMIT ?
            """,
            (contact_id, limit),
        ) as cursor:
            rows = await cursor.fetchall()
            return list(reversed([dict(r) for r in rows]))


async def count_messages(contact_id: str, direction: str = "in") -> int:
    async with get_db() as db:
        async with db.execute(
            "SELECT COUNT(*) FROM messages WHERE contact_id = ? AND direction = ?",
            (contact_id, direction),
        ) as cursor:
            row = await cursor.fetchone()
            return row[0] if row else 0


# ── Suggestions log ───────────────────────────────────────────────────────────

async def log_suggestions(message_id: int, suggestions: List[str]) -> None:
    async with get_db() as db:
        await db.execute(
            """
            INSERT INTO suggestions_log (message_id, suggestions, created_at)
            VALUES (?, ?, datetime('now'))
            """,
            (message_id, json.dumps(suggestions)),
        )
        await db.commit()


# ── Selected chats ────────────────────────────────────────────────────────────

async def get_selected_chats() -> List[Dict[str, Any]]:
    async with get_db() as db:
        async with db.execute(
            "SELECT * FROM selected_chats ORDER BY selected_at ASC"
        ) as cursor:
            rows = await cursor.fetchall()
            return [dict(r) for r in rows]


async def is_chat_selected(chat_id: str) -> bool:
    async with get_db() as db:
        async with db.execute(
            "SELECT 1 FROM selected_chats WHERE chat_id = ?", (chat_id,)
        ) as cursor:
            row = await cursor.fetchone()
            return row is not None


async def add_selected_chat(chat_id: str, chat_name: str) -> None:
    async with get_db() as db:
        await db.execute(
            """
            INSERT INTO selected_chats (chat_id, chat_name, selected_at)
            VALUES (?, ?, datetime('now'))
            ON CONFLICT(chat_id) DO UPDATE SET chat_name = excluded.chat_name
            """,
            (chat_id, chat_name),
        )
        await db.commit()


async def remove_selected_chat(chat_id: str) -> None:
    async with get_db() as db:
        await db.execute("DELETE FROM selected_chats WHERE chat_id = ?", (chat_id,))
        await db.commit()


async def count_selected_chats() -> int:
    async with get_db() as db:
        async with db.execute("SELECT COUNT(*) FROM selected_chats") as cursor:
            row = await cursor.fetchone()
            return row[0] if row else 0


# ── User profile ──────────────────────────────────────────────────────────────

async def get_user_profile() -> Optional[Dict[str, Any]]:
    async with get_db() as db:
        async with db.execute("SELECT * FROM user_profile WHERE id = 1") as cursor:
            row = await cursor.fetchone()
            return dict(row) if row else None


async def upsert_user_profile(
    writing_style: dict,
    about_me: list,
    conversation_themes: list,
    total_messages_analyzed: int,
    name: Optional[str] = None,
) -> None:
    async with get_db() as db:
        await db.execute(
            """
            INSERT INTO user_profile (id, name, writing_style, about_me, conversation_themes,
                                      total_messages_analyzed, last_updated)
            VALUES (1, ?, ?, ?, ?, ?, datetime('now'))
            ON CONFLICT(id) DO UPDATE SET
                name = COALESCE(excluded.name, user_profile.name),
                writing_style = excluded.writing_style,
                about_me = excluded.about_me,
                conversation_themes = excluded.conversation_themes,
                total_messages_analyzed = excluded.total_messages_analyzed,
                last_updated = datetime('now')
            """,
            (
                name,
                json.dumps(writing_style),
                json.dumps(about_me),
                json.dumps(conversation_themes),
                total_messages_analyzed,
            ),
        )
        await db.commit()


async def count_out_messages_for_selected(selected_chat_ids: List[str]) -> int:
    """Count total outgoing messages across a set of chat IDs."""
    if not selected_chat_ids:
        return 0
    placeholders = ",".join("?" * len(selected_chat_ids))
    async with get_db() as db:
        async with db.execute(
            f"SELECT COUNT(*) FROM messages WHERE contact_id IN ({placeholders}) AND direction = 'out'",
            selected_chat_ids,
        ) as cursor:
            row = await cursor.fetchone()
            return row[0] if row else 0


# ── Chat analysis ──────────────────────────────────────────────────────────────

async def get_chat_analysis(chat_id: str) -> Optional[Dict[str, Any]]:
    async with get_db() as db:
        async with db.execute(
            "SELECT * FROM chat_analysis WHERE chat_id = ?", (chat_id,)
        ) as cursor:
            row = await cursor.fetchone()
            if not row:
                return None
            result = dict(row)
            for field in ("peak_hours", "peak_days", "main_topics", "key_insights"):
                val = result.get(field)
                if isinstance(val, str):
                    try:
                        result[field] = json.loads(val)
                    except Exception:
                        result[field] = {} if field in ("peak_hours", "peak_days") else []
            return result


async def upsert_chat_analysis(chat_id: str, **fields) -> None:
    """INSERT OR REPLACE a chat_analysis row. JSON-encodes dict/list fields."""
    # JSON-encode dict/list fields
    for key in ("peak_hours", "peak_days", "main_topics", "key_insights"):
        if key in fields and isinstance(fields[key], (dict, list)):
            fields[key] = json.dumps(fields[key])

    # Build column list (always include chat_id)
    cols = ["chat_id"] + list(fields.keys())
    vals = [chat_id] + list(fields.values())
    placeholders = ", ".join("?" * len(vals))
    col_names = ", ".join(cols)

    # Build ON CONFLICT update clause (skip chat_id)
    update_clause = ", ".join(f"{c} = excluded.{c}" for c in fields.keys())

    async with get_db() as db:
        await db.execute(
            f"""
            INSERT INTO chat_analysis ({col_names}) VALUES ({placeholders})
            ON CONFLICT(chat_id) DO UPDATE SET {update_clause}
            """,
            vals,
        )
        await db.commit()


# ── Scheduled messages ─────────────────────────────────────────────────────────

async def create_scheduled_message(
    contact_id: str, body: str, scheduled_at: str
) -> int:
    """Insert a scheduled message. scheduled_at must be UTC ISO8601."""
    async with get_db() as db:
        cursor = await db.execute(
            """
            INSERT INTO scheduled_messages (contact_id, body, scheduled_at, status, created_at)
            VALUES (?, ?, ?, 'pending', datetime('now'))
            """,
            (contact_id, body, scheduled_at),
        )
        await db.commit()
        return cursor.lastrowid


async def get_scheduled_messages(
    contact_id: Optional[str] = None, status: Optional[str] = None
) -> List[Dict[str, Any]]:
    query = "SELECT * FROM scheduled_messages WHERE 1=1"
    params: list = []
    if contact_id:
        query += " AND contact_id = ?"
        params.append(contact_id)
    if status:
        query += " AND status = ?"
        params.append(status)
    query += " ORDER BY scheduled_at ASC"
    async with get_db() as db:
        async with db.execute(query, params) as cursor:
            rows = await cursor.fetchall()
            return [dict(r) for r in rows]


async def get_due_scheduled_messages() -> List[Dict[str, Any]]:
    """Return pending messages whose scheduled_at is in the past (UTC)."""
    async with get_db() as db:
        async with db.execute(
            """
            SELECT * FROM scheduled_messages
            WHERE status = 'pending'
              AND scheduled_at <= datetime('now')
            ORDER BY scheduled_at ASC
            """,
        ) as cursor:
            rows = await cursor.fetchall()
            return [dict(r) for r in rows]


async def update_scheduled_message_status(
    msg_id: int, status: str, sent_at: Optional[str] = None
) -> None:
    async with get_db() as db:
        if sent_at:
            await db.execute(
                "UPDATE scheduled_messages SET status = ?, sent_at = ? WHERE id = ?",
                (status, sent_at, msg_id),
            )
        else:
            await db.execute(
                "UPDATE scheduled_messages SET status = ? WHERE id = ?",
                (status, msg_id),
            )
        await db.commit()
