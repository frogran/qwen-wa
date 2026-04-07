'use client';

import { useEffect, useState, useCallback } from 'react';
import { api, ScheduledMessage } from '@/lib/api';
import { WsEvent } from '@/lib/websocket';

const ISRAEL_OFFSET_HOURS = 3;

function formatIsraelTime(utcStr: string): string {
  const d = new Date(utcStr.endsWith('Z') ? utcStr : utcStr + 'Z');
  const israel = new Date(d.getTime() + ISRAEL_OFFSET_HOURS * 60 * 60 * 1000);
  return israel.toLocaleString('en-IL', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }) + ' IL';
}

interface Props {
  contactId: string;
  wsEvents?: WsEvent | null;
}

export default function ScheduledMessages({ contactId, wsEvents }: Props) {
  const [messages, setMessages] = useState<ScheduledMessage[]>([]);
  const [cancelling, setCancelling] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await api.getScheduled(contactId);
      setMessages(data);
    } catch {
      // Silently ignore — feature is optional
    }
  }, [contactId]);

  useEffect(() => {
    load();
  }, [load]);

  // Refresh on relevant WS events
  useEffect(() => {
    if (!wsEvents) return;
    const { event, data } = wsEvents as { event: string; data: { contact_id?: string } };
    if (
      (event === 'scheduled_sent' || event === 'scheduled_failed') &&
      data.contact_id === contactId
    ) {
      load();
    }
  }, [wsEvents, contactId, load]);

  const handleCancel = async (id: number) => {
    setCancelling(id);
    try {
      await api.cancelScheduled(id);
      setMessages((prev) => prev.filter((m) => m.id !== id));
    } catch (e) {
      alert('Failed to cancel: ' + (e instanceof Error ? e.message : String(e)));
    } finally {
      setCancelling(null);
    }
  };

  if (messages.length === 0) return null;

  return (
    <div className="border-t border-orange-100 bg-orange-50/60 px-4 py-3">
      <p className="text-xs font-semibold text-orange-700 uppercase tracking-wide mb-2">
        Scheduled ({messages.length})
      </p>
      <div className="flex flex-col gap-2">
        {messages.map((m) => (
          <div
            key={m.id}
            className="flex items-start justify-between gap-3 bg-white border border-orange-200 rounded-xl px-3 py-2"
          >
            <div className="flex flex-col gap-0.5 flex-1 min-w-0">
              <p className="text-xs text-orange-600 font-medium">
                {formatIsraelTime(m.scheduled_at)}
              </p>
              <p className="text-sm text-gray-700 truncate">{m.body}</p>
            </div>
            <button
              onClick={() => handleCancel(m.id)}
              disabled={cancelling === m.id}
              className="flex-shrink-0 text-xs px-2.5 py-1 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 disabled:opacity-40 transition"
            >
              {cancelling === m.id ? '…' : 'Cancel'}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
