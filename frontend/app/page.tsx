'use client';

import { useEffect, useState, useCallback } from 'react';
import { api, ChatSummary, SelectedChat } from '@/lib/api';
import { wsClient, WsEvent } from '@/lib/websocket';
import ChatList from '@/components/ChatList';
import StatusBar from '@/components/StatusBar';
import EmptyState from '@/components/EmptyState';
import ChatPicker from '@/components/ChatPicker';

export default function HomePage() {
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [loadingChats, setLoadingChats] = useState(true);
  const [showPicker, setShowPicker] = useState(false);
  const [bridgeOk, setBridgeOk] = useState<boolean | null>(null);
  const [llmReady, setLlmReady] = useState(false);
  const [llmLoading, setLlmLoading] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);

  const loadSelectedChats = useCallback(async () => {
    try {
      const selected = await api.getSelectedChats();
      const ids = new Set(selected.map((s: SelectedChat) => s.chat_id));
      setSelectedIds(ids);

      if (ids.size === 0) {
        setShowPicker(true);
        setLoadingChats(false);
        return;
      }

      // Build chat list from selected chats (bridge may be offline)
      const chatList: ChatSummary[] = selected.map((s: SelectedChat) => ({
        id: s.chat_id,
        name: s.chat_name,
        unread_count: 0,
        last_message: null,
      }));

      // Try to enrich with live data from bridge
      try {
        const bridgeChats = await api.getChats();
        const bridgeMap = new Map(bridgeChats.map((c) => [c.id, c]));
        const enriched = chatList.map((c) => bridgeMap.get(c.id) || c);
        setChats(enriched);
      } catch {
        // Bridge offline — show selected chats without enrichment
        setChats(chatList);
      }
    } catch {
      setBridgeOk(false);
    } finally {
      setLoadingChats(false);
    }
  }, []);

  // Load initial data
  useEffect(() => {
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

    loadHealth();
    loadSelectedChats();

    const interval = setInterval(loadHealth, 5000);
    return () => clearInterval(interval);
  }, [loadSelectedChats]);

  // WebSocket
  useEffect(() => {
    wsClient.connect();

    const checkConnected = setInterval(() => {
      setWsConnected(wsClient.isConnected());
    }, 1000);

    const unsub = wsClient.subscribe((ev: WsEvent) => {
      if (ev.event === 'status') {
        const d = ev.data as { llm_ready?: boolean; llm_loading?: boolean };
        if (typeof d.llm_ready === 'boolean') setLlmReady(d.llm_ready);
        if (typeof d.llm_loading === 'boolean') setLlmLoading(d.llm_loading);
      }

      if (ev.event === 'new_message') {
        const d = ev.data as {
          contact_id: string;
          contact_name: string;
          body: string;
          timestamp: string;
          direction: string;
        };

        // Only update chat list for selected chats
        if (!selectedIds.has(d.contact_id)) return;

        setChats((prev) => {
          const existing = prev.find((c) => c.id === d.contact_id);
          const updated: ChatSummary = existing
            ? {
                ...existing,
                unread_count: d.direction === 'in' ? existing.unread_count + 1 : existing.unread_count,
                last_message: {
                  body: d.body,
                  timestamp: d.timestamp,
                  from_me: d.direction === 'out',
                },
              }
            : {
                id: d.contact_id,
                name: d.contact_name,
                unread_count: d.direction === 'in' ? 1 : 0,
                last_message: {
                  body: d.body,
                  timestamp: d.timestamp,
                  from_me: d.direction === 'out',
                },
              };
          return [updated, ...prev.filter((c) => c.id !== d.contact_id)];
        });
      }

      if (ev.event === 'chat_selected' || ev.event === 'chat_deselected') {
        // Re-sync selection from server after picker changes
        loadSelectedChats();
      }
    });

    return () => {
      unsub();
      clearInterval(checkConnected);
    };
  }, [selectedIds, loadSelectedChats]);

  const handlePickerDone = () => {
    setShowPicker(false);
    setLoadingChats(true);
    loadSelectedChats();
  };

  return (
    <div className="flex flex-col h-screen">
      {showPicker && <ChatPicker onDone={handlePickerDone} />}
      <StatusBar
        bridgeOk={bridgeOk}
        llmReady={llmReady}
        llmLoading={llmLoading}
        wsConnected={wsConnected}
      />
      <div className="flex flex-1 overflow-hidden">
        <aside className="w-80 bg-white border-r border-gray-200 flex flex-col">
          <div className="px-4 py-3 border-b border-gray-100 flex items-center justify-between">
            <div>
              <h1 className="font-semibold text-wa-teal text-lg">Qwen-WA</h1>
              <p className="text-xs text-gray-400">AI reply suggestions</p>
            </div>
            <div className="flex items-center gap-1">
              <a
                href="/local-chat"
                title="Chat directly with Qwen"
                className="text-gray-400 hover:text-wa-teal transition p-1 rounded-full hover:bg-gray-100 text-sm"
              >
                🤖
              </a>
              <button
                onClick={() => setShowPicker(true)}
                title="Manage selected chats"
                className="text-gray-400 hover:text-wa-teal transition p-1 rounded-full hover:bg-gray-100"
              >
                &#9881;
              </button>
            </div>
          </div>
          <div className="flex-1 overflow-y-auto">
            {loadingChats ? (
              <div className="p-6 text-center text-gray-400 text-sm">Loading chats…</div>
            ) : chats.length === 0 ? (
              <div className="p-6 text-center text-gray-400 text-sm">
                {bridgeOk === false
                  ? 'Bridge offline — start the bridge to see chats'
                  : 'No chats selected yet'}
              </div>
            ) : (
              <ChatList chats={chats} />
            )}
          </div>
        </aside>
        <main className="flex-1 flex items-center justify-center bg-wa-bg">
          <EmptyState />
        </main>
      </div>
    </div>
  );
}
