/**
 * API client for the FastAPI backend.
 */

const BACKEND = process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:8000';

export interface ChatSummary {
  id: string;
  name: string;
  unread_count: number;
  last_message?: {
    body: string;
    timestamp: string;
    from_me: boolean;
  } | null;
}

export interface Message {
  id: number;
  contact_id: string;
  direction: 'in' | 'out';
  body: string;
  timestamp: string;
  language?: string;
}

export interface WritingStyle {
  tone: string;
  formality: string;
  emoji_use: string;
  avg_length: string;
}

export interface ContactProfile {
  id: string;
  name?: string;
  relationship: string;
  language_pref: string;
  writing_style: WritingStyle;
  key_facts: string[];
  recent_topics: string[];
  last_updated?: string;
}

export interface HealthStatus {
  status: string;
  llm_ready: boolean;
  llm_loading: boolean;
  bridge_connected: boolean;
}

export interface SelectedChat {
  chat_id: string;
  chat_name: string;
  selected_at: string;
}

export interface UserProfile {
  name?: string;
  writing_style: WritingStyle;
  about_me: string[];
  conversation_themes: string[];
  total_messages_analyzed: number;
  last_updated?: string;
}

export interface ScheduledMessage {
  id: number;
  contact_id: string;
  body: string;
  scheduled_at: string; // UTC ISO8601
  status: 'pending' | 'sent' | 'cancelled' | 'failed';
  created_at: string;
  sent_at?: string | null;
}

export interface ChatAnalysis {
  chat_id: string;
  total_messages: number;
  my_messages: number;
  their_messages: number;
  avg_my_length: number;
  avg_their_length: number;
  avg_response_time_sec: number;
  peak_hours: Record<string, number>;
  peak_days: Record<string, number>;
  first_message_at: string | null;
  last_message_at: string | null;
  relationship_summary: string | null;
  main_topics: string[];
  communication_tone: string | null;
  key_insights: string[];
  analysis_version: number;
  last_analyzed: string | null;
}

async function fetchJson<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${BACKEND}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`API ${path} → ${res.status}: ${text}`);
  }
  return res.json();
}

export const api = {
  health: () => fetchJson<HealthStatus>('/health'),

  getChats: () => fetchJson<ChatSummary[]>('/chats'),

  getMessages: (contactId: string, limit = 50) =>
    fetchJson<Message[]>(`/messages/${encodeURIComponent(contactId)}?limit=${limit}`),

  getContacts: () => fetchJson<ContactProfile[]>('/contacts'),

  getContact: (contactId: string) =>
    fetchJson<ContactProfile>(`/contacts/${encodeURIComponent(contactId)}`),

  updateContact: (contactId: string, data: Partial<ContactProfile>) =>
    fetchJson<ContactProfile>(`/contacts/${encodeURIComponent(contactId)}`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  getSelectedChats: () => fetchJson<SelectedChat[]>('/selected-chats'),

  addSelectedChat: (chatId: string, chatName: string) =>
    fetchJson<{ status: string; chat_id: string }>('/selected-chats', {
      method: 'POST',
      body: JSON.stringify({ chat_id: chatId, chat_name: chatName }),
    }),

  removeSelectedChat: (chatId: string) =>
    fetchJson<{ status: string; chat_id: string }>(
      `/selected-chats/${encodeURIComponent(chatId)}`,
      { method: 'DELETE' }
    ),

  getUserProfile: () => fetchJson<UserProfile>('/user-profile'),

  getAnalysis: (chatId: string) =>
    fetchJson<ChatAnalysis>(`/analysis/${encodeURIComponent(chatId)}`),

  triggerAnalysis: (chatId: string) =>
    fetchJson<{ status: string; chat_id: string }>(
      `/analysis/${encodeURIComponent(chatId)}`,
      { method: 'POST', body: '{}' }
    ).then(() => undefined),

  getSuggestions: (contactId: string) =>
    fetchJson<{ suggestions: string[]; language: string; last_direction: string }>(
      `/suggestions/${encodeURIComponent(contactId)}`
    ).then((r) => r.suggestions),

  scheduleMessage: (contactId: string, body: string, scheduledAtUtc: string) =>
    fetchJson<{ status: string; id: number; scheduled_at: string }>('/schedule', {
      method: 'POST',
      body: JSON.stringify({ contact_id: contactId, body, scheduled_at: scheduledAtUtc }),
    }),

  getScheduled: (contactId?: string) => {
    const qs = contactId ? `?contact_id=${encodeURIComponent(contactId)}&status=pending` : '?status=pending';
    return fetchJson<ScheduledMessage[]>(`/schedule${qs}`);
  },

  cancelScheduled: (id: number) =>
    fetchJson<{ status: string; id: number }>(`/schedule/${id}`, { method: 'DELETE' }),
};
