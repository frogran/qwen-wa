"""
Per-chat analytics: full history analysis and incremental counter updates.
"""

import json
import logging
import os
import re
from datetime import datetime, timezone
from typing import Dict, Any, Optional, List

import httpx

import db
import llm
import memory

logger = logging.getLogger(__name__)

BRIDGE_URL = os.getenv("BRIDGE_URL", "http://localhost:3001")
USER_NAME = os.getenv("USER_NAME", "You")

DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]


def _parse_ts(ts: str) -> Optional[datetime]:
    try:
        return datetime.fromisoformat(ts.replace("Z", "+00:00"))
    except Exception:
        return None


def _compute_stats(messages: List[Dict]) -> Dict[str, Any]:
    """Compute quantitative stats from a list of raw bridge messages."""
    total = len(messages)
    my_msgs = [m for m in messages if m.get("direction") == "out"]
    their_msgs = [m for m in messages if m.get("direction") == "in"]

    avg_my_len = (
        sum(len(m.get("body", "")) for m in my_msgs) / len(my_msgs) if my_msgs else 0
    )
    avg_their_len = (
        sum(len(m.get("body", "")) for m in their_msgs) / len(their_msgs)
        if their_msgs
        else 0
    )

    # Response times: for each in→out consecutive pair
    response_times = []
    prev_in_ts = None
    for m in messages:
        ts = _parse_ts(m.get("timestamp", ""))
        if m.get("direction") == "in":
            prev_in_ts = ts
        elif m.get("direction") == "out" and prev_in_ts and ts:
            delta = (ts - prev_in_ts).total_seconds()
            if 0 < delta < 86400:  # ignore > 1 day gaps
                response_times.append(delta)
            prev_in_ts = None

    avg_response = (
        sorted(response_times)[len(response_times) // 2] if response_times else 0
    )  # median

    # Peak hours
    peak_hours: Dict[str, int] = {}
    for m in messages:
        ts = _parse_ts(m.get("timestamp", ""))
        if ts:
            h = str(ts.hour)
            peak_hours[h] = peak_hours.get(h, 0) + 1

    # Peak days
    peak_days: Dict[str, int] = {}
    for m in messages:
        ts = _parse_ts(m.get("timestamp", ""))
        if ts:
            day = DAY_NAMES[ts.weekday()]
            peak_days[day] = peak_days.get(day, 0) + 1

    first_at = messages[0].get("timestamp") if messages else None
    last_at = messages[-1].get("timestamp") if messages else None

    return {
        "total_messages": total,
        "my_messages": len(my_msgs),
        "their_messages": len(their_msgs),
        "avg_my_length": round(avg_my_len, 1),
        "avg_their_length": round(avg_their_len, 1),
        "avg_response_time_sec": round(avg_response, 1),
        "peak_hours": peak_hours,
        "peak_days": peak_days,
        "first_message_at": first_at,
        "last_message_at": last_at,
    }


def _build_sample(messages: List[Dict], chat_name: str, limit: int = 300) -> str:
    """Format last `limit` messages as alternating Me/contact lines."""
    sample = messages[-limit:]
    lines = []
    for m in sample:
        speaker = "Me" if m.get("direction") == "out" else chat_name
        lines.append(f"{speaker}: {m.get('body', '')}")
    return "\n".join(lines)


def _run_qualitative_llm(sample: str, chat_name: str) -> Dict[str, Any]:
    """Call LLM synchronously to get qualitative analysis. Returns parsed dict."""
    system_prompt = "You analyze WhatsApp conversations. Return valid JSON only."
    prompt = f"""Here are messages between {USER_NAME} and {chat_name}:

{sample}

Return only this JSON (no markdown, no explanation):
{{
  "relationship_summary": "2-3 sentence description of the relationship",
  "main_topics": ["topic1", "topic2"],
  "communication_tone": "one sentence describing tone",
  "key_insights": ["insight1", "insight2"]
}}"""

    raw = llm.generate(prompt, max_tokens=600, temperature=0.3, system_prompt=system_prompt)
    cleaned = re.sub(r"```(?:json)?\s*", "", raw).replace("```", "").strip()
    match = re.search(r'\{.*\}', cleaned, re.DOTALL)
    if not match:
        return {}
    return json.loads(match.group(0))


async def run_full_analysis(chat_id: str, chat_name: str) -> Dict[str, Any]:
    """
    Fetch full chat history from bridge, compute stats + LLM qualitative analysis,
    persist to chat_analysis table, and return the full analysis dict.
    """
    logger.info(f"Starting full analysis for {chat_name} ({chat_id})")

    # 1. Fetch full history from bridge
    try:
        async with httpx.AsyncClient(timeout=120) as client:
            r = await client.get(f"{BRIDGE_URL}/full-messages/{chat_id}")
            r.raise_for_status()
            messages = r.json()
    except Exception as e:
        logger.error(f"Failed to fetch full history for {chat_id}: {e}")
        raise

    if not messages:
        logger.warning(f"No messages found for {chat_id}")
        return {}

    # 2. Compute quantitative stats
    stats = _compute_stats(messages)

    # 3. LLM qualitative analysis (needs LLM ready)
    qualitative: Dict[str, Any] = {}
    if llm.is_ready():
        try:
            sample = _build_sample(messages, chat_name, limit=300)
            qualitative = _run_qualitative_llm(sample, chat_name)
        except Exception as e:
            logger.warning(f"Qualitative analysis failed for {chat_id}: {e}")
    else:
        logger.warning("LLM not ready — skipping qualitative analysis")

    # 4. Persist to DB
    now = datetime.now(timezone.utc).isoformat()
    existing = await db.get_chat_analysis(chat_id)
    version = (existing.get("analysis_version", 0) + 1) if existing else 1

    await db.upsert_chat_analysis(
        chat_id,
        **stats,
        relationship_summary=qualitative.get("relationship_summary"),
        main_topics=qualitative.get("main_topics", []),
        communication_tone=qualitative.get("communication_tone"),
        key_insights=qualitative.get("key_insights", []),
        analysis_version=version,
        last_analyzed=now,
    )

    # 5. Contribute OUT messages to user_profile
    try:
        selected = await db.get_selected_chats()
        selected_ids = [c["chat_id"] for c in selected]
        if selected_ids:
            await memory.extract_user_profile(selected_ids)
    except Exception as e:
        logger.warning(f"User profile update skipped after analysis: {e}")

    result = await db.get_chat_analysis(chat_id)
    logger.info(f"✅ Full analysis complete for {chat_name} (v{version})")
    return result or {}


async def update_analysis_incremental(chat_id: str, new_message: Dict[str, Any]) -> None:
    """
    Called on each webhook message. Updates counters without re-running LLM.
    Skips if no existing analysis row.
    """
    existing = await db.get_chat_analysis(chat_id)
    if not existing:
        return  # Full analysis hasn't run yet; skip

    direction = new_message.get("direction", "in")
    body = new_message.get("body", "")
    timestamp = new_message.get("timestamp", "")

    total = existing.get("total_messages", 0) + 1
    my_msgs = existing.get("my_messages", 0)
    their_msgs = existing.get("their_messages", 0)
    avg_my = existing.get("avg_my_length", 0.0)
    avg_their = existing.get("avg_their_length", 0.0)

    body_len = len(body)

    if direction == "out":
        my_msgs += 1
        # Running average: new_avg = (old_avg * (n-1) + new_val) / n
        avg_my = (avg_my * (my_msgs - 1) + body_len) / my_msgs
    else:
        their_msgs += 1
        avg_their = (avg_their * (their_msgs - 1) + body_len) / their_msgs

    # Update peak_hours and peak_days
    peak_hours = existing.get("peak_hours") or {}
    peak_days = existing.get("peak_days") or {}
    if isinstance(peak_hours, str):
        try:
            peak_hours = json.loads(peak_hours)
        except Exception:
            peak_hours = {}
    if isinstance(peak_days, str):
        try:
            peak_days = json.loads(peak_days)
        except Exception:
            peak_days = {}

    ts = _parse_ts(timestamp)
    if ts:
        h = str(ts.hour)
        peak_hours[h] = peak_hours.get(h, 0) + 1
        day = DAY_NAMES[ts.weekday()]
        peak_days[day] = peak_days.get(day, 0) + 1

    await db.upsert_chat_analysis(
        chat_id,
        total_messages=total,
        my_messages=my_msgs,
        their_messages=their_msgs,
        avg_my_length=round(avg_my, 1),
        avg_their_length=round(avg_their, 1),
        peak_hours=peak_hours,
        peak_days=peak_days,
        last_message_at=timestamp or existing.get("last_message_at"),
    )
