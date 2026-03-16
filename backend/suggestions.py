"""
Prompt builder and suggestion generator.
Generates exactly 3 reply suggestions per incoming message.

Bug fix: previously the contact's writing_style was used as the user's style.
Now the system prompt correctly uses user_profile for the user's own style,
and contact profile for the contact-specific context.
"""

import json
import logging
from typing import List, Dict, Optional, Any

import llm
import db
import memory

logger = logging.getLogger(__name__)

# User's own name (configurable via .env)
import os
USER_NAME = os.getenv("USER_NAME", "You")


def build_system_prompt(
    contact_profile: Dict[str, Any],
    contact_name: str,
    user_profile: Optional[Dict[str, Any]] = None,
) -> str:
    """
    Construct the per-contact system prompt.
    Uses user_profile for the user's own style/facts,
    and contact_profile for contact-specific context.
    """
    # ── User profile fields ───────────────────────────────────────────────────
    up = user_profile or {}
    uws = up.get("writing_style") or {}
    if isinstance(uws, str):
        try:
            uws = json.loads(uws)
        except Exception:
            uws = {}

    about_me = up.get("about_me") or []
    if isinstance(about_me, str):
        try:
            about_me = json.loads(about_me)
        except Exception:
            about_me = []

    user_themes = up.get("conversation_themes") or []
    if isinstance(user_themes, str):
        try:
            user_themes = json.loads(user_themes)
        except Exception:
            user_themes = []

    about_me_str = (
        "\n".join(f"  - {f}" for f in about_me[:5])
        if about_me else "  (still learning...)"
    )
    user_themes_str = ", ".join(user_themes[:5]) if user_themes else "general"

    # ── Contact profile fields ────────────────────────────────────────────────
    key_facts = contact_profile.get("key_facts") or []
    if isinstance(key_facts, str):
        try:
            key_facts = json.loads(key_facts)
        except Exception:
            key_facts = []

    recent_topics = contact_profile.get("recent_topics") or []
    if isinstance(recent_topics, str):
        try:
            recent_topics = json.loads(recent_topics)
        except Exception:
            recent_topics = []

    relationship = contact_profile.get("relationship", "acquaintance")

    facts_str = (
        "\n".join(f"  - {f}" for f in key_facts[:5]) if key_facts else "  (none recorded yet)"
    )
    topics_str = ", ".join(recent_topics[:5]) if recent_topics else "general"

    return f"""You help {USER_NAME} reply to WhatsApp messages.

About {USER_NAME}:
{about_me_str}

{USER_NAME}'s writing style:
- Tone: {uws.get('tone', 'friendly')}
- Formality: {uws.get('formality', 'casual')}
- Emoji use: {uws.get('emoji_use', 'moderate')}
- Typical message length: {uws.get('avg_length', 'medium')}

Topics {USER_NAME} often discusses: {user_themes_str}

Contact: {contact_name} ({relationship})
Key facts about {contact_name}:
{facts_str}
Recent topics with {contact_name}: {topics_str}"""


def build_user_prompt(
    contact_name: str,
    incoming_message: str,
    conversation_history: List[Dict],
    language: str,
    last_direction: str = "in",
) -> str:
    """Construct the per-message user prompt."""
    # Format last 20 messages as conversation history
    history_lines = []
    for msg in conversation_history[-20:]:
        speaker = "Me" if msg["direction"] == "out" else contact_name
        history_lines.append(f"[{speaker}]: {msg['body']}")

    history_str = "\n".join(history_lines) if history_lines else "(no prior messages)"

    lang_instruction = "Hebrew (right-to-left)" if language == "he" else "English"
    if language == "mixed":
        lang_instruction = "the same language as the conversation (Hebrew or English)"

    if last_direction == "out":
        # Last message was sent BY the user — suggest what to say next
        situation = f"""The last message in this conversation was sent BY {USER_NAME}.
Generate 3 suggestions for what {USER_NAME} could say NEXT to continue the conversation."""
    else:
        situation = f"""Latest message from {contact_name}:
"{incoming_message}"

Generate exactly 3 reply suggestions for {USER_NAME} to respond."""

    return f"""Recent conversation:
{history_str}

{situation}

Reply in {lang_instruction}.
Each reply must match {USER_NAME}'s natural writing style.
Vary the tone across the 3 replies: [casual, balanced, thoughtful].
Keep each reply concise and natural — like a real WhatsApp message.

Return ONLY a JSON array with exactly 3 strings:
["reply1", "reply2", "reply3"]"""


async def generate_suggestions(
    contact_id: str,
    contact_name: str,
    incoming_message: str,
    message_id: int,
    language: str,
    last_direction: str = "in",
) -> List[str]:
    """
    Main entry point: build prompts, call LLM, return 3 suggestions.
    Logs results to suggestions_log table.
    Always generates regardless of direction; framing adapts based on last_direction.
    """
    if not llm.is_ready():
        logger.warning("LLM not ready — returning placeholder suggestions")
        return [
            "I'll get back to you shortly!",
            "Thanks for the message, let me think about it.",
            "Got it, will respond soon!",
        ]

    # Fetch contact profile
    profile_row = await db.get_contact(contact_id)
    contact_profile = memory.parse_profile(profile_row) or {}

    # Fetch user profile (shared across all chats)
    user_profile_row = await db.get_user_profile()
    user_profile = memory.parse_user_profile(user_profile_row)

    # Fetch conversation history
    history = await db.get_messages(contact_id, limit=20)
    # Exclude the just-saved message from history display
    history = [m for m in history if m["id"] != message_id]

    system_prompt = build_system_prompt(contact_profile, contact_name, user_profile)
    user_prompt = build_user_prompt(
        contact_name, incoming_message, history, language, last_direction
    )

    logger.info(
        f"Generating suggestions for {contact_name} "
        f"(last_direction={last_direction})..."
    )

    suggestions = llm.generate_json_list(
        user_prompt,
        max_tokens=600,
        temperature=0.75,
        system_prompt=system_prompt,
    )

    # Ensure we have exactly 3
    while len(suggestions) < 3:
        suggestions.append(suggestions[-1] if suggestions else "...")
    suggestions = suggestions[:3]

    # Log to DB
    await db.log_suggestions(message_id, suggestions)

    logger.info(f"✅ Generated {len(suggestions)} suggestions")
    return suggestions
