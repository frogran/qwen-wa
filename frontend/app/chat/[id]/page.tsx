'use client';

import { useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { api, Message, ContactProfile, UserProfile } from '@/lib/api';
import { wsClient, WsEvent } from '@/lib/websocket';
import ChatList from '@/components/ChatList';
import MessageBubble from '@/components/MessageBubble';
import SuggestionCard from '@/components/SuggestionCard';
import ContactProfilePanel from '@/components/ContactProfile';
import UserMemoryPanel from '@/components/UserMemoryPanel';
import ChatDashboard from '@/components/ChatDashboard';
import StatusBar from '@/components/StatusBar';
import ScheduledMessages from '@/components/ScheduledMessages';

interface SuggestionsState {
  messageId: number;
  suggestions: string[];
  language: string;
  generating: boolean;
}

type ProfileTab = 'contact' | 'me' | 'analytics';

export default function ChatPage() {
  const params = useParams();
  const contactId = decodeURIComponent(params.id as string);

  const [messages, setMessages] = useState<Message[]>([]);
  const [profile, setProfile] = useState<ContactProfile | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [suggestions, setSuggestions] = useState<SuggestionsState>({
    messageId: 0,
    suggestions: [],
    language: 'en',
    generating: false,
  });
  const [showProfile, setShowProfile] = useState(false);
  const [profileTab, setProfileTab] = useState<ProfileTab>('contact');
  const [bridgeOk, setBridgeOk] = useState<boolean | null>(null);
  const [llmReady, setLlmReady] = useState(false);
  const [llmLoading, setLlmLoading] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [chats, setChats] = useState<ReturnType<typeof Object.create>>([]);
  const [regenerating, setRegenerating] = useState(false);
  const [lastWsEvent, setLastWsEvent] = useState<WsEvent | null>(null);

  const bottomRef = useRef<HTMLDivElement>(null);

  // Load messages and profile
  useEffect(() => {
    const load = async () => {
      try {
        const [msgs, prof, up] = await Promise.all([
          api.getMessages(contactId, 50),
          api.getContact(contactId).catch(() => null),
          api.getUserProfile().catch(() => null),
        ]);
        setMessages(msgs);
        setProfile(prof);
        setUserProfile(up);
      } catch (e) {
        console.error('Failed to load chat data:', e);
      }
    };

    const loadChats = async () => {
      try {
        const c = await api.getChats();
        setChats(c);
      } catch {}
    };

    const loadHealth = async () => {
      try {
        const h = await api.health();
        setBridgeOk(h.bridge_connected);
        setLlmReady(h.llm_ready);
        setLlmLoading(h.llm_loading);
      } catch {
        setBridgeOk(false);
      }
    };

    load();
    loadChats();
    loadHealth();

    const healthInterval = setInterval(loadHealth, 5000);
    return () => clearInterval(healthInterval);
  }, [contactId]);

  // Scroll to bottom when messages change
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // WebSocket
  useEffect(() => {
    wsClient.connect();

    const checkConn = setInterval(() => setWsConnected(wsClient.isConnected()), 1000);

    const unsub = wsClient.subscribe((ev: WsEvent) => {
      setLastWsEvent(ev);
      if (ev.event === 'status') {
        const d = ev.data as { llm_ready?: boolean; llm_loading?: boolean };
        if (typeof d.llm_ready === 'boolean') setLlmReady(d.llm_ready);
        if (typeof d.llm_loading === 'boolean') setLlmLoading(d.llm_loading);
      }

      if (ev.event === 'new_message') {
        const d = ev.data as {
          contact_id: string;
          id: number;
          body: string;
          timestamp: string;
          direction: string;
          language?: string;
        };

        if (d.contact_id !== contactId) return;

        const newMsg: Message = {
          id: d.id,
          contact_id: d.contact_id,
          direction: d.direction as 'in' | 'out',
          body: d.body,
          timestamp: d.timestamp,
          language: d.language,
        };

        setMessages((prev) => [...prev, newMsg]);
        // Always show generating state on any new message
        setSuggestions((prev) => ({
          ...prev,
          messageId: d.id,
          generating: true,
        }));
      }

      if (ev.event === 'suggestions_ready') {
        const d = ev.data as {
          contact_id: string;
          message_id: number;
          suggestions: string[];
          language: string;
        };
        if (d.contact_id !== contactId) return;

        setSuggestions({
          messageId: d.message_id,
          suggestions: d.suggestions,
          language: d.language,
          generating: false,
        });
        setRegenerating(false);
      }

      if (ev.event === 'suggestions_error') {
        const d = ev.data as { contact_id: string };
        if (d.contact_id !== contactId) return;
        setSuggestions((prev) => ({ ...prev, generating: false }));
        setRegenerating(false);
      }

      if (ev.event === 'profile_updated') {
        const d = ev.data as { contact_id: string };
        if (d.contact_id !== contactId) return;
        api.getContact(contactId).then(setProfile).catch(() => {});
      }
    });

    return () => {
      unsub();
      clearInterval(checkConn);
    };
  }, [contactId]);

  const handleRegenerate = async () => {
    if (regenerating || suggestions.generating) return;
    setRegenerating(true);
    setSuggestions((prev) => ({ ...prev, generating: true }));
    try {
      const newSuggestions = await api.getSuggestions(contactId);
      setSuggestions((prev) => ({
        ...prev,
        suggestions: newSuggestions,
        generating: false,
      }));
    } catch {
      setSuggestions((prev) => ({ ...prev, generating: false }));
    } finally {
      setRegenerating(false);
    }
  };

  const contactName = profile?.name || messages[0]?.contact_id || contactId;

  return (
    <div className="flex flex-col h-screen">
      <StatusBar
        bridgeOk={bridgeOk}
        llmReady={llmReady}
        llmLoading={llmLoading}
        wsConnected={wsConnected}
      />
      <div className="flex flex-1 overflow-hidden">
        {/* Sidebar */}
        <aside className="w-80 bg-white border-r border-gray-200 flex flex-col">
          <div className="px-4 py-3 border-b border-gray-100">
            <a href="/" className="font-semibold text-wa-teal text-lg hover:underline">
              Qwen-WA
            </a>
            <p className="text-xs text-gray-400">AI reply suggestions</p>
          </div>
          <div className="flex-1 overflow-y-auto">
            <ChatList chats={chats} activeId={contactId} />
          </div>
        </aside>

        {/* Chat area */}
        <div className="flex flex-1 flex-col overflow-hidden">
          {/* Chat header */}
          <div className="bg-wa-header text-white px-4 py-3 flex items-center justify-between shadow-sm">
            <div>
              <p className="font-semibold">{contactName}</p>
              {profile && (
                <p className="text-xs text-green-200">
                  {profile.relationship} ·{' '}
                  {profile.language_pref === 'he'
                    ? 'Hebrew'
                    : profile.language_pref === 'mixed'
                    ? 'Hebrew/English'
                    : 'English'}
                </p>
              )}
            </div>
            <div className="flex gap-2 items-center">
              {showProfile && (
                <div className="flex bg-white/20 rounded-full text-xs overflow-hidden">
                  <button
                    onClick={() => setProfileTab('contact')}
                    className={`px-3 py-1.5 transition ${
                      profileTab === 'contact' ? 'bg-white/30 font-semibold' : 'hover:bg-white/10'
                    }`}
                  >
                    Contact
                  </button>
                  <button
                    onClick={() => setProfileTab('me')}
                    className={`px-3 py-1.5 transition ${
                      profileTab === 'me' ? 'bg-white/30 font-semibold' : 'hover:bg-white/10'
                    }`}
                  >
                    About Me
                  </button>
                  <button
                    onClick={() => setProfileTab('analytics')}
                    className={`px-3 py-1.5 transition ${
                      profileTab === 'analytics' ? 'bg-white/30 font-semibold' : 'hover:bg-white/10'
                    }`}
                  >
                    📊 Analytics
                  </button>
                </div>
              )}
              <button
                onClick={() => setShowProfile((v) => !v)}
                className="text-xs bg-white/20 hover:bg-white/30 px-3 py-1.5 rounded-full transition"
              >
                {showProfile ? 'Hide' : 'Profile'}
              </button>
            </div>
          </div>

          <div className="flex flex-1 overflow-hidden">
            {/* Messages + suggestions */}
            <div className="flex flex-col flex-1 overflow-hidden">
              {/* Messages */}
              <div className="flex-1 overflow-y-auto p-4 space-y-1">
                {messages.length === 0 ? (
                  <div className="text-center text-gray-400 text-sm mt-8">No messages yet</div>
                ) : (
                  messages.map((msg) => (
                    <MessageBubble key={msg.id} message={msg} />
                  ))
                )}
                <div ref={bottomRef} />
              </div>

              {/* Suggestions panel — always visible */}
              <div className="border-t border-gray-200 bg-gray-50 p-4">
                <div className="flex items-center justify-between mb-3">
                  <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">
                    AI Reply Suggestions
                    {suggestions.generating && (
                      <span className="ml-2 text-wa-green animate-pulse">generating…</span>
                    )}
                  </p>
                  <button
                    onClick={handleRegenerate}
                    disabled={suggestions.generating || !llmReady}
                    className="text-xs text-wa-teal hover:text-wa-teal/80 disabled:opacity-40 transition flex items-center gap-1"
                    title="Regenerate suggestions"
                  >
                    ↺ Regenerate
                  </button>
                </div>
                {suggestions.generating ? (
                  <div className="grid grid-cols-1 gap-2">
                    {[0, 1, 2].map((i) => (
                      <div key={i} className="h-12 bg-gray-200 rounded-xl animate-pulse" />
                    ))}
                  </div>
                ) : suggestions.suggestions.length > 0 ? (
                  <div className="grid grid-cols-1 gap-2">
                    {suggestions.suggestions.map((text, i) => (
                      <SuggestionCard
                        key={i}
                        text={text}
                        index={i}
                        language={suggestions.language}
                        contactId={contactId}
                      />
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-gray-400 text-center py-3">
                    {llmReady
                      ? 'Click ↺ Regenerate to get suggestions'
                      : llmLoading
                      ? 'LLM loading…'
                      : 'LLM not connected'}
                  </p>
                )}
              </div>

              {/* Scheduled messages */}
              <ScheduledMessages contactId={contactId} wsEvents={lastWsEvent} />
            </div>

            {/* Side panel */}
            {showProfile && profileTab === 'contact' && profile && (
              <ContactProfilePanel profile={profile} />
            )}
            {showProfile && profileTab === 'me' && (
              <UserMemoryPanel profile={userProfile} />
            )}
            {showProfile && profileTab === 'analytics' && (
              <div className="w-80 border-l border-gray-200 bg-white overflow-hidden flex flex-col">
                <ChatDashboard chatId={contactId} chatName={contactName} />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
