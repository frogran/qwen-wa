from pydantic import BaseModel, Field
from typing import Optional, List
from datetime import datetime


class WebhookPayload(BaseModel):
    contact_id: str
    contact_name: str
    body: str
    timestamp: str
    direction: str  # 'in' | 'out'
    chat_name: Optional[str] = None


class MessageOut(BaseModel):
    id: int
    contact_id: str
    direction: str
    body: str
    timestamp: str
    language: Optional[str] = None


class WritingStyle(BaseModel):
    tone: str = "friendly"
    formality: str = "casual"
    emoji_use: str = "moderate"
    avg_length: str = "medium"


class ContactProfile(BaseModel):
    id: str
    name: Optional[str] = None
    relationship: str = "acquaintance"
    language_pref: str = "en"
    writing_style: WritingStyle = Field(default_factory=WritingStyle)
    key_facts: List[str] = Field(default_factory=list)
    recent_topics: List[str] = Field(default_factory=list)
    last_updated: Optional[str] = None


class SuggestionsResponse(BaseModel):
    contact_id: str
    message_id: int
    suggestions: List[str]
    language: str


class ChatSummary(BaseModel):
    id: str
    name: str
    unread_count: int
    last_message: Optional[dict] = None


class WsEvent(BaseModel):
    event: str  # 'new_message' | 'suggestions_ready' | 'profile_updated'
    data: dict
