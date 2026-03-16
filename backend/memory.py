"""
Contact memory management.
- Auto-bootstraps contact profiles from chat history on first encounter.
- Periodically re-extracts writing style and key facts after N new messages.
- Language detection per message using langdetect.
- Shared user profile: extracts personality/habits from OWN outgoing messages.
"""

import json
import logging
from typing import Optional, List, Dict, Any

logger = logging.getLogger(__name__)

# Update contact profile after every N incoming messages from a contact
STYLE_UPDATE_INTERVAL = 5

# Update user profile after every N outgoing messages across all selected chats
USER_PROFILE_UPDATE_INTERVAL = 10

# ── Language detection ────────────────────────────────────────────────────────

def detect_language(text: str) -> str:
    """Return 'he', 'en', or 'mixed'. Falls back to 'en' on error."""
    if not text or len(text.strip()) < 3:
        return "en"
    try:
        from langdetect import detect, LangDetectException
        lang = detect(text)
        if lang == "he":
            return "he"
        return "en"
    except Exception:
        return "en"


def detect_language_for_conversation(messages: List[Dict]) -> str:
    """
    Detect dominant language across a list of messages.
    Returns 'he', 'en', or 'mixed'.
    """
    counts = {"he": 0, "en": 0}
    for msg in messages[-20:]:  # Use recent messages only
        lang = detect_language(msg.get("body", ""))
        counts[lang] = counts.get(lang, 0) + 1

    total = sum(counts.values())
    if total == 0:
        return "en"
    he_ratio = counts.get("he", 0) / total
    if he_ratio > 0.7:
        return "he"
    if he_ratio > 0.2:
        return "mixed"
    return "en"


# ── Profile bootstrap ─────────────────────────────────────────────────────────

async def bootstrap_contact(
    contact_id: str,
    contact_name: str,
    messages: List[Dict],
) -> None:
    """
    Called on first encounter with a contact.
    Runs a quick style-extraction prompt over the last 50 messages.
    """
    import db

    await db.upsert_contact(contact_id, contact_name)

    if not messages:
        return

    # Detect language preference
    lang_pref = detect_language_for_conversation(messages)
    await db.update_contact_profile(contact_id, language_pref=lang_pref)

    # Extract style if LLM is ready
    try:
        import llm
        if llm.is_ready():
            await _extract_and_save_style(contact_id, contact_name, messages)
    except Exception as e:
        logger.warning(f"Style extraction skipped during bootstrap: {e}")

    # Also seed the user profile from OUT messages in this new chat
    try:
        selected = await db.get_selected_chats()
        selected_ids = [c["chat_id"] for c in selected]
        if selected_ids:
            await extract_user_profile(selected_ids)
    except Exception as e:
        logger.warning(f"User profile seed skipped during bootstrap: {e}")


async def _extract_and_save_style(
    contact_id: str,
    contact_name: str,
    messages: List[Dict],
) -> None:
    """Use LLM to extract writing style and key facts from message history."""
    import llm
    import db

    # Format last 50 messages for the prompt
    history = "\n".join(
        f"[{'ME' if m['direction'] == 'out' else contact_name}]: {m['body']}"
        for m in messages[-50:]
    )

    system_prompt = (
        "You are a conversation analyst. Analyze chat messages and extract structured information. "
        "Always respond with valid JSON only."
    )

    prompt = f"""Analyze this WhatsApp conversation history and extract:
1. The writing style of the person named "{contact_name}" (the non-ME side)
2. Key facts about them
3. Recent topics discussed

Conversation:
{history}

Return ONLY this JSON (no markdown, no explanation):
{{
  "writing_style": {{
    "tone": "<friendly|warm|professional|casual|humorous|serious>",
    "formality": "<formal|semi-formal|casual|very_casual>",
    "emoji_use": "<none|rare|moderate|frequent>",
    "avg_length": "<short|medium|long>"
  }},
  "key_facts": ["fact1", "fact2"],
  "recent_topics": ["topic1", "topic2", "topic3"],
  "relationship": "<friend|colleague|family|acquaintance>"
}}"""

    try:
        raw = llm.generate(prompt, max_tokens=400, temperature=0.3,
                           system_prompt=system_prompt)

        # Strip markdown fences
        import re
        cleaned = re.sub(r"```(?:json)?\s*", "", raw).replace("```", "").strip()
        match = re.search(r'\{.*\}', cleaned, re.DOTALL)
        if not match:
            return

        data = json.loads(match.group(0))

        await db.update_contact_profile(
            contact_id,
            relationship=data.get("relationship"),
            writing_style=data.get("writing_style"),
            key_facts=data.get("key_facts", []),
            recent_topics=data.get("recent_topics", []),
        )
        logger.info(f"✅ Profile updated for {contact_name}")
    except Exception as e:
        logger.warning(f"Style extraction failed for {contact_id}: {e}")


# ── Periodic update trigger ───────────────────────────────────────────────────

async def maybe_update_profile(contact_id: str, contact_name: str) -> None:
    """
    Called after each incoming message. Triggers re-extraction every
    STYLE_UPDATE_INTERVAL incoming messages.
    """
    import db

    count = await db.count_messages(contact_id, direction="in")
    if count > 0 and count % STYLE_UPDATE_INTERVAL == 0:
        logger.info(f"Triggering style re-extraction for {contact_name} (msg #{count})")
        messages = await db.get_messages(contact_id, limit=50)
        await _extract_and_save_style(contact_id, contact_name, messages)


# ── Profile accessors ─────────────────────────────────────────────────────────

def parse_profile(row: Optional[Dict]) -> Optional[Dict]:
    """Parse JSON fields in a raw contact row from SQLite."""
    if not row:
        return None
    result = dict(row)
    for field in ("writing_style", "key_facts", "recent_topics"):
        val = result.get(field)
        if isinstance(val, str):
            try:
                result[field] = json.loads(val)
            except Exception:
                result[field] = {} if field == "writing_style" else []
    return result


def parse_user_profile(row: Optional[Dict]) -> Optional[Dict]:
    """Parse JSON fields in a raw user_profile row from SQLite."""
    if not row:
        return None
    result = dict(row)
    for field in ("writing_style", "about_me", "conversation_themes"):
        val = result.get(field)
        if isinstance(val, str):
            try:
                result[field] = json.loads(val)
            except Exception:
                result[field] = {} if field == "writing_style" else []
    return result


# ── User profile extraction ───────────────────────────────────────────────────

async def extract_user_profile(selected_chat_ids: List[str]) -> None:
    """
    Analyze outgoing messages across selected chats to build a shared user profile.
    Merges results with the existing profile (additive, never erases facts).
    """
    import db
    import llm

    if not llm.is_ready():
        logger.info("User profile extraction skipped — LLM not ready")
        return

    # Collect up to 30 OUT messages per chat (max 150 total)
    all_out_messages: List[str] = []
    for chat_id in selected_chat_ids:
        try:
            msgs = await db.get_messages(chat_id, limit=60)
            out_msgs = [m["body"] for m in msgs if m["direction"] == "out"][:30]
            all_out_messages.extend(out_msgs)
            if len(all_out_messages) >= 150:
                break
        except Exception:
            continue

    if not all_out_messages:
        logger.info("No outgoing messages found for user profile extraction")
        return

    sample = "\n".join(f"- {msg}" for msg in all_out_messages[:150])

    # Load existing profile to merge with
    existing_row = await db.get_user_profile()
    existing_profile = parse_user_profile(existing_row) or {}
    existing_json = json.dumps({
        "writing_style": existing_profile.get("writing_style", {}),
        "about_me": existing_profile.get("about_me", []),
        "conversation_themes": existing_profile.get("conversation_themes", []),
    })

    system_prompt = (
        "You are analyzing a person's messaging habits. "
        "Return valid JSON only — no markdown, no explanation."
    )

    prompt = f"""Here are WhatsApp messages written by the user across several conversations:
{sample}

Current profile (add to it, never erase existing facts):
{existing_json}

Return ONLY this JSON:
{{
  "writing_style": {{"tone": "...", "formality": "...", "emoji_use": "...", "avg_length": "..."}},
  "about_me": ["fact1", "fact2"],
  "conversation_themes": ["theme1", "theme2"]
}}"""

    try:
        raw = llm.generate(prompt, max_tokens=500, temperature=0.3, system_prompt=system_prompt)

        import re
        cleaned = re.sub(r"```(?:json)?\s*", "", raw).replace("```", "").strip()
        match = re.search(r'\{.*\}', cleaned, re.DOTALL)
        if not match:
            logger.warning("User profile extraction: no JSON found in LLM response")
            return

        data = json.loads(match.group(0))

        # Merge about_me and conversation_themes (additive, deduplicate)
        existing_about = existing_profile.get("about_me", [])
        new_about = data.get("about_me", [])
        merged_about = existing_about + [f for f in new_about if f not in existing_about]

        existing_themes = existing_profile.get("conversation_themes", [])
        new_themes = data.get("conversation_themes", [])
        merged_themes = existing_themes + [t for t in new_themes if t not in existing_themes]

        total = await db.count_out_messages_for_selected(selected_chat_ids)
        prev_total = existing_profile.get("total_messages_analyzed", 0)

        await db.upsert_user_profile(
            writing_style=data.get("writing_style", existing_profile.get("writing_style", {})),
            about_me=merged_about[:30],  # cap at 30 facts
            conversation_themes=merged_themes[:20],  # cap at 20 themes
            total_messages_analyzed=max(total, prev_total),
        )
        logger.info(f"✅ User profile updated ({len(merged_about)} facts, {len(merged_themes)} themes)")
    except Exception as e:
        logger.warning(f"User profile extraction failed: {e}")


async def maybe_update_user_profile() -> None:
    """
    Called after each incoming message. Triggers user profile re-extraction
    every USER_PROFILE_UPDATE_INTERVAL outgoing messages across all selected chats.
    """
    import db

    selected = await db.get_selected_chats()
    selected_ids = [c["chat_id"] for c in selected]
    if not selected_ids:
        return

    total = await db.count_out_messages_for_selected(selected_ids)
    if total > 0 and total % USER_PROFILE_UPDATE_INTERVAL == 0:
        logger.info(f"Triggering user profile update (out msg #{total})")
        await extract_user_profile(selected_ids)
