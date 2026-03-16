'use client';

import { useEffect, useState } from 'react';
import { api, ChatSummary, SelectedChat } from '@/lib/api';

const MAX_SELECTED = parseInt(process.env.NEXT_PUBLIC_MAX_SELECTED_CHATS || '5', 10);

interface Props {
  onDone: () => void;
}

export default function ChatPicker({ onDone }: Props) {
  const [allChats, setAllChats] = useState<ChatSummary[]>([]);
  const [previouslySelected, setPreviouslySelected] = useState<Set<string>>(new Set());
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [chatNames, setChatNames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [bridgeOffline, setBridgeOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const load = async () => {
      try {
        const [chats, selected] = await Promise.all([
          api.getChats(),
          api.getSelectedChats(),
        ]);
        setAllChats(chats);

        const prevSet = new Set(selected.map((s: SelectedChat) => s.chat_id));
        setPreviouslySelected(prevSet);
        setChecked(new Set(prevSet));

        const names: Record<string, string> = {};
        for (const c of chats) names[c.id] = c.name;
        for (const s of selected) names[s.chat_id] = s.chat_name;
        setChatNames(names);
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        if (msg.includes('503') || msg.includes('Bridge')) {
          setBridgeOffline(true);
        } else {
          setError(msg);
        }
      } finally {
        setLoading(false);
      }
    };
    load();
  }, []);

  const toggle = (chatId: string, chatName: string) => {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(chatId)) {
        next.delete(chatId);
      } else {
        if (next.size >= MAX_SELECTED) return prev; // block 6th
        next.add(chatId);
        setChatNames((n) => ({ ...n, [chatId]: chatName }));
      }
      return next;
    });
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      // Add newly checked chats
      for (const chatId of Array.from(checked)) {
        if (!previouslySelected.has(chatId)) {
          await api.addSelectedChat(chatId, chatNames[chatId] || chatId);
        }
      }
      // Remove unchecked previously-selected chats
      for (const chatId of Array.from(previouslySelected)) {
        if (!checked.has(chatId)) {
          await api.removeSelectedChat(chatId);
        }
      }
      onDone();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const selectedCount = checked.size;
  const atMax = selectedCount >= MAX_SELECTED;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md mx-4 flex flex-col max-h-[80vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-gray-100">
          <h2 className="text-lg font-semibold text-gray-800">Select Chats to Monitor</h2>
          <p className="text-sm text-gray-400 mt-0.5">
            Choose up to {MAX_SELECTED} conversations for AI suggestions
          </p>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 py-3">
          {loading ? (
            <div className="text-center py-8 text-gray-400 text-sm">Loading chats…</div>
          ) : bridgeOffline ? (
            <div className="text-center py-8 text-sm text-orange-500">
              <p className="font-medium">Bridge is offline</p>
              <p className="text-gray-400 mt-1">Start the WhatsApp bridge to load chats</p>
            </div>
          ) : error ? (
            <div className="text-center py-8 text-sm text-red-500">{error}</div>
          ) : allChats.length === 0 ? (
            <div className="text-center py-8 text-gray-400 text-sm">No chats available</div>
          ) : (
            <ul className="space-y-1">
              {allChats.map((chat) => {
                const isChecked = checked.has(chat.id);
                const isDisabled = !isChecked && atMax;
                return (
                  <li key={chat.id}>
                    <label
                      className={`flex items-center gap-3 px-3 py-2.5 rounded-xl cursor-pointer transition ${
                        isChecked
                          ? 'bg-wa-teal/10'
                          : isDisabled
                          ? 'opacity-40 cursor-not-allowed'
                          : 'hover:bg-gray-50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        disabled={isDisabled}
                        onChange={() => toggle(chat.id, chat.name)}
                        className="w-4 h-4 accent-wa-teal"
                      />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-gray-800 truncate">{chat.name}</p>
                        {chat.last_message && (
                          <p className="text-xs text-gray-400 truncate">{chat.last_message.body}</p>
                        )}
                      </div>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-gray-100 flex items-center justify-between gap-3">
          <div className="text-sm text-gray-500">
            <span className={atMax ? 'text-wa-teal font-medium' : ''}>
              {selectedCount}/{MAX_SELECTED} selected
            </span>
            {atMax && (
              <span className="ml-2 text-xs text-orange-500">Maximum reached</span>
            )}
          </div>
          <div className="flex gap-2">
            {previouslySelected.size > 0 && (
              <button
                onClick={onDone}
                className="px-4 py-2 text-sm text-gray-500 hover:text-gray-700 transition"
              >
                Cancel
              </button>
            )}
            <button
              onClick={handleSave}
              disabled={saving || selectedCount === 0}
              className="px-5 py-2 text-sm font-medium bg-wa-teal text-white rounded-lg hover:bg-wa-teal/90 disabled:opacity-50 disabled:cursor-not-allowed transition"
            >
              {saving ? 'Saving…' : `Save selection (${selectedCount}/${MAX_SELECTED})`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
