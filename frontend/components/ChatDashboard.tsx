'use client';

import { useEffect, useState, useCallback } from 'react';
import { api, ChatAnalysis } from '@/lib/api';
import { wsClient, WsEvent } from '@/lib/websocket';

interface Props {
  chatId: string;
  chatName: string;
}

const DAY_ORDER = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function BarChart({
  data,
  labels,
  maxBars = 24,
}: {
  data: Record<string, number>;
  labels?: string[];
  maxBars?: number;
}) {
  const keys = labels ?? Array.from({ length: maxBars }, (_, i) => String(i));
  const values = keys.map((k) => data[k] ?? 0);
  const max = Math.max(...values, 1);

  return (
    <div className="flex items-end gap-0.5 h-16">
      {keys.map((key, i) => {
        const pct = Math.round((values[i] / max) * 100);
        return (
          <div key={key} className="flex flex-col items-center flex-1 min-w-0">
            <div
              className="w-full bg-wa-teal/70 rounded-t"
              style={{ height: `${pct}%`, minHeight: values[i] > 0 ? 2 : 0 }}
              title={`${key}: ${values[i]}`}
            />
            {(i % Math.ceil(keys.length / 8) === 0 || keys.length <= 8) && (
              <span className="text-[9px] text-gray-400 truncate w-full text-center">
                {key}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="bg-gray-50 rounded-xl p-3 text-center">
      <p className="text-xl font-bold text-gray-800">{value}</p>
      <p className="text-xs text-gray-500 mt-0.5">{label}</p>
    </div>
  );
}

function formatResponseTime(secs: number): string {
  if (secs < 60) return `${Math.round(secs)}s`;
  if (secs < 3600) return `${Math.round(secs / 60)}m`;
  return `${(secs / 3600).toFixed(1)}h`;
}

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return iso;
  }
}

export default function ChatDashboard({ chatId, chatName }: Props) {
  const [analysis, setAnalysis] = useState<ChatAnalysis | null>(null);
  const [loading, setLoading] = useState(true);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadAnalysis = useCallback(async () => {
    setError(null);
    try {
      const data = await api.getAnalysis(chatId);
      setAnalysis(data);
    } catch (e: unknown) {
      if (e instanceof Error && e.message.includes('404')) {
        setAnalysis(null);
      } else {
        setError(e instanceof Error ? e.message : 'Failed to load analysis');
      }
    } finally {
      setLoading(false);
    }
  }, [chatId]);

  useEffect(() => {
    setLoading(true);
    setAnalysis(null);
    loadAnalysis();
  }, [loadAnalysis]);

  useEffect(() => {
    const unsub = wsClient.subscribe((ev: WsEvent) => {
      if (ev.event === 'analysis_started') {
        const d = ev.data as { chat_id: string };
        if (d.chat_id === chatId) setAnalyzing(true);
      }
      if (ev.event === 'analysis_ready') {
        const d = ev.data as { chat_id: string };
        if (d.chat_id === chatId) {
          setAnalyzing(false);
          loadAnalysis();
        }
      }
      if (ev.event === 'analysis_error') {
        const d = ev.data as { chat_id: string; error: string };
        if (d.chat_id === chatId) {
          setAnalyzing(false);
          setError(d.error || 'Analysis failed');
        }
      }
    });
    return unsub;
  }, [chatId, loadAnalysis]);

  const handleTrigger = async () => {
    setAnalyzing(true);
    setError(null);
    try {
      await api.triggerAnalysis(chatId);
    } catch (e: unknown) {
      setAnalyzing(false);
      setError(e instanceof Error ? e.message : 'Failed to start analysis');
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-32 text-gray-400 text-sm">
        Loading…
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-4 text-sm text-red-500">
        Error: {error}
        <button
          onClick={handleTrigger}
          className="ml-3 text-wa-teal underline"
        >
          Retry
        </button>
      </div>
    );
  }

  if (!analysis && !analyzing) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 p-8 text-center">
        <p className="text-gray-500 text-sm">No analysis yet for this chat.</p>
        <button
          onClick={handleTrigger}
          className="bg-wa-teal text-white text-sm px-4 py-2 rounded-lg hover:bg-wa-teal/90 transition"
        >
          Run Analysis
        </button>
      </div>
    );
  }

  const totalPct = (n: number) =>
    analysis && analysis.total_messages > 0
      ? `${Math.round((n / analysis.total_messages) * 100)}%`
      : '—';

  return (
    <div className="overflow-y-auto p-4 space-y-4 text-sm">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="font-semibold text-gray-800">Chat Analytics</h2>
          {analysis?.last_analyzed && (
            <p className="text-xs text-gray-400">
              Last analyzed: {formatDate(analysis.last_analyzed)}
            </p>
          )}
        </div>
        <button
          onClick={handleTrigger}
          disabled={analyzing}
          className="text-xs bg-wa-teal/10 text-wa-teal px-3 py-1.5 rounded-full hover:bg-wa-teal/20 transition disabled:opacity-50"
        >
          {analyzing ? 'Analyzing…' : 'Re-analyze ↺'}
        </button>
      </div>

      {analyzing && !analysis && (
        <div className="flex items-center gap-2 text-wa-teal text-xs animate-pulse">
          <div className="w-2 h-2 rounded-full bg-wa-teal animate-bounce" />
          Running analysis on full chat history…
        </div>
      )}

      {analysis && (
        <>
          {/* Message counts */}
          <div className="grid grid-cols-3 gap-2">
            <StatCard label="Total" value={analysis.total_messages.toLocaleString()} />
            <StatCard
              label="My msgs"
              value={`${analysis.my_messages.toLocaleString()} (${totalPct(analysis.my_messages)})`}
            />
            <StatCard
              label="Their msgs"
              value={`${analysis.their_messages.toLocaleString()} (${totalPct(analysis.their_messages)})`}
            />
          </div>

          {/* Lengths + response time */}
          <div className="bg-gray-50 rounded-xl p-3 space-y-1">
            <p className="text-xs text-gray-500 font-medium uppercase tracking-wide">
              Message lengths
            </p>
            <p>
              My avg: <span className="font-semibold">{Math.round(analysis.avg_my_length)} chars</span>
              &nbsp;·&nbsp; Their avg:{' '}
              <span className="font-semibold">{Math.round(analysis.avg_their_length)} chars</span>
            </p>
            {analysis.avg_response_time_sec > 0 && (
              <p>
                Avg response time:{' '}
                <span className="font-semibold">
                  {formatResponseTime(analysis.avg_response_time_sec)}
                </span>
              </p>
            )}
            {analysis.first_message_at && (
              <p className="text-xs text-gray-400">
                First message: {formatDate(analysis.first_message_at)}
              </p>
            )}
          </div>

          {/* Peak hours */}
          {Object.keys(analysis.peak_hours).length > 0 && (
            <div className="bg-gray-50 rounded-xl p-3 space-y-2">
              <p className="text-xs text-gray-500 font-medium uppercase tracking-wide">
                Peak hours
              </p>
              <BarChart data={analysis.peak_hours} maxBars={24} />
            </div>
          )}

          {/* Peak days */}
          {Object.keys(analysis.peak_days).length > 0 && (
            <div className="bg-gray-50 rounded-xl p-3 space-y-2">
              <p className="text-xs text-gray-500 font-medium uppercase tracking-wide">
                Peak days
              </p>
              <BarChart data={analysis.peak_days} labels={DAY_ORDER} />
            </div>
          )}

          {/* Qualitative */}
          {analysis.relationship_summary && (
            <div className="bg-blue-50 rounded-xl p-3 space-y-1">
              <p className="text-xs text-blue-500 font-medium uppercase tracking-wide">
                Relationship
              </p>
              <p className="text-gray-700">{analysis.relationship_summary}</p>
            </div>
          )}

          {analysis.main_topics.length > 0 && (
            <div className="bg-gray-50 rounded-xl p-3 space-y-2">
              <p className="text-xs text-gray-500 font-medium uppercase tracking-wide">
                Main Topics
              </p>
              <div className="flex flex-wrap gap-1.5">
                {analysis.main_topics.map((t, i) => (
                  <span
                    key={i}
                    className="bg-wa-teal/10 text-wa-teal text-xs px-2 py-0.5 rounded-full"
                  >
                    {t}
                  </span>
                ))}
              </div>
            </div>
          )}

          {analysis.communication_tone && (
            <div className="bg-gray-50 rounded-xl p-3">
              <p className="text-xs text-gray-500 font-medium uppercase tracking-wide mb-1">
                Tone
              </p>
              <p className="text-gray-700">{analysis.communication_tone}</p>
            </div>
          )}

          {analysis.key_insights.length > 0 && (
            <div className="bg-gray-50 rounded-xl p-3 space-y-1">
              <p className="text-xs text-gray-500 font-medium uppercase tracking-wide">
                Key Insights
              </p>
              <ul className="space-y-1">
                {analysis.key_insights.map((ins, i) => (
                  <li key={i} className="flex gap-2 text-gray-700">
                    <span className="text-wa-teal">•</span>
                    {ins}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </div>
  );
}
