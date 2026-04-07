"""
Smoke tests for the new selected_chats + user_profile features.
Run with:  cd backend && python test_new_features.py
"""
import asyncio
import json
import os
import sys
import tempfile
from pathlib import Path

# Point DB at a temp file so we don't touch production data
tmp = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
tmp.close()
os.environ["_TEST_DB"] = tmp.name

# Monkey-patch DB_PATH before importing db
import importlib
import db as _db_module

_db_module.DB_PATH = Path(tmp.name)

import db


async def run():
    failures = []

    # ── init ──────────────────────────────────────────────────────────────────
    await db.init_db()
    print("✅ init_db()")

    # ── selected_chats ────────────────────────────────────────────────────────

    # Empty at start
    result = await db.get_selected_chats()
    assert result == [], f"Expected [], got {result}"
    print("✅ get_selected_chats() empty")

    # is_chat_selected false
    assert not await db.is_chat_selected("chat1"), "Should not be selected yet"
    print("✅ is_chat_selected() → False for unknown")

    # add
    await db.add_selected_chat("chat1", "Alice")
    await db.add_selected_chat("chat2", "Bob")
    chats = await db.get_selected_chats()
    assert len(chats) == 2, f"Expected 2 selected chats, got {len(chats)}"
    assert chats[0]["chat_id"] == "chat1"
    assert chats[0]["chat_name"] == "Alice"
    print("✅ add_selected_chat() + get_selected_chats()")

    # is_chat_selected true
    assert await db.is_chat_selected("chat1"), "chat1 should be selected"
    assert not await db.is_chat_selected("chat99"), "chat99 should not be selected"
    print("✅ is_chat_selected() → True/False")

    # count
    count = await db.count_selected_chats()
    assert count == 2, f"Expected count 2, got {count}"
    print("✅ count_selected_chats() = 2")

    # upsert (name update)
    await db.add_selected_chat("chat1", "Alice Updated")
    chats = await db.get_selected_chats()
    alice = next(c for c in chats if c["chat_id"] == "chat1")
    assert alice["chat_name"] == "Alice Updated", f"Name not updated: {alice}"
    print("✅ add_selected_chat() upsert updates name")

    # remove
    await db.remove_selected_chat("chat2")
    count = await db.count_selected_chats()
    assert count == 1, f"Expected count 1 after remove, got {count}"
    assert not await db.is_chat_selected("chat2"), "chat2 should be removed"
    print("✅ remove_selected_chat()")

    # ── user_profile ──────────────────────────────────────────────────────────

    # Empty at start
    profile = await db.get_user_profile()
    assert profile is None, f"Expected None, got {profile}"
    print("✅ get_user_profile() → None when empty")

    # upsert
    await db.upsert_user_profile(
        writing_style={"tone": "friendly", "formality": "casual", "emoji_use": "moderate", "avg_length": "short"},
        about_me=["works in tech", "has a dog"],
        conversation_themes=["sports", "food"],
        total_messages_analyzed=10,
        name="Test User",
    )
    profile = await db.get_user_profile()
    assert profile is not None, "Profile should exist after upsert"
    assert profile["name"] == "Test User"
    assert profile["total_messages_analyzed"] == 10
    ws = json.loads(profile["writing_style"])
    assert ws["tone"] == "friendly"
    facts = json.loads(profile["about_me"])
    assert "works in tech" in facts
    print("✅ upsert_user_profile() + get_user_profile()")

    # upsert again — should update, not duplicate row
    await db.upsert_user_profile(
        writing_style={"tone": "warm", "formality": "semi-formal", "emoji_use": "rare", "avg_length": "medium"},
        about_me=["works in tech", "has a dog", "likes hiking"],
        conversation_themes=["sports", "food", "travel"],
        total_messages_analyzed=20,
    )
    profile = await db.get_user_profile()
    assert profile["total_messages_analyzed"] == 20, "Should update total"
    ws2 = json.loads(profile["writing_style"])
    assert ws2["tone"] == "warm", "Should update writing style"
    # name should be preserved (COALESCE)
    assert profile["name"] == "Test User", "Name should be preserved when None passed"
    facts2 = json.loads(profile["about_me"])
    assert len(facts2) == 3, f"Should have 3 facts, got {facts2}"
    print("✅ upsert_user_profile() idempotent update")

    # ── count_out_messages_for_selected ───────────────────────────────────────

    # Add contacts and messages
    await db.upsert_contact("chat1", "Alice")
    await db.save_message("chat1", "out", "Hello!", "2024-01-01T10:00:00", "en")
    await db.save_message("chat1", "out", "How are you?", "2024-01-01T10:01:00", "en")
    await db.save_message("chat1", "in", "Fine thanks!", "2024-01-01T10:02:00", "en")

    count_out = await db.count_out_messages_for_selected(["chat1"])
    assert count_out == 2, f"Expected 2 OUT messages, got {count_out}"

    count_empty = await db.count_out_messages_for_selected([])
    assert count_empty == 0, "Empty list should return 0"
    print("✅ count_out_messages_for_selected()")

    # ── memory.parse_user_profile ──────────────────────────────────────────────
    import memory
    raw = await db.get_user_profile()
    parsed = memory.parse_user_profile(raw)
    assert isinstance(parsed["writing_style"], dict), "writing_style should be dict"
    assert isinstance(parsed["about_me"], list), "about_me should be list"
    assert isinstance(parsed["conversation_themes"], list), "conversation_themes should be list"
    print("✅ memory.parse_user_profile()")

    # ── suggestions.build_system_prompt ───────────────────────────────────────
    import suggestions
    contact_profile = {
        "writing_style": {"tone": "professional", "formality": "formal"},
        "key_facts": ["CEO of Acme Corp", "owns 2 cats"],
        "recent_topics": ["Q4 budget", "team hiring"],
        "relationship": "colleague",
    }
    user_profile_data = {
        "writing_style": {"tone": "friendly", "formality": "casual", "emoji_use": "moderate", "avg_length": "short"},
        "about_me": ["software engineer", "coffee enthusiast"],
        "conversation_themes": ["tech", "coffee"],
    }
    prompt = suggestions.build_system_prompt(contact_profile, "Alice", user_profile_data)
    # User's own style should appear
    assert "friendly" in prompt, "User tone should appear in prompt"
    assert "casual" in prompt, "User formality should appear in prompt"
    # Contact's professional style should NOT appear as user's style
    assert "professional" not in prompt or "Alice" in prompt.split("professional")[0]
    # Contact facts should appear
    assert "CEO of Acme Corp" in prompt
    assert "Q4 budget" in prompt
    # User facts should appear
    assert "software engineer" in prompt
    print("✅ suggestions.build_system_prompt() uses user_profile correctly")

    # ── Test with no user_profile (fallback) ──────────────────────────────────
    prompt_no_up = suggestions.build_system_prompt(contact_profile, "Alice", None)
    assert "Alice" in prompt_no_up
    assert "CEO of Acme Corp" in prompt_no_up
    print("✅ suggestions.build_system_prompt() works with no user_profile (fallback)")

    print("\n🎉 All tests passed!")


if __name__ == "__main__":
    try:
        asyncio.run(run())
    finally:
        Path(tmp.name).unlink(missing_ok=True)
