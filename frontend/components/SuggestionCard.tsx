'use client';

import { useState } from 'react';
import clsx from 'clsx';
import { api } from '@/lib/api';

interface Props {
  text: string;
  index: number;
  language: string;
  contactId: string;
}

const TONE_LABELS = ['Casual', 'Balanced', 'Thoughtful'];
const TONE_COLORS = [
  'border-blue-200 bg-blue-50 hover:bg-blue-100',
  'border-green-200 bg-green-50 hover:bg-green-100',
  'border-purple-200 bg-purple-50 hover:bg-purple-100',
];
const TONE_BADGE = [
  'bg-blue-100 text-blue-700',
  'bg-green-100 text-green-700',
  'bg-purple-100 text-purple-700',
];

// Israel is UTC+3 (IDT) / UTC+2 (IST). We use fixed +3 per user's use-case.
const ISRAEL_OFFSET_HOURS = 3;

function toIsraelTime(date: Date): Date {
  return new Date(date.getTime() + ISRAEL_OFFSET_HOURS * 60 * 60 * 1000);
}

function fromIsraelTime(date: Date): Date {
  return new Date(date.getTime() - ISRAEL_OFFSET_HOURS * 60 * 60 * 1000);
}

/** Format a Date as the value string for <input type="datetime-local"> (YYYY-MM-DDTHH:mm) */
function toDatetimeLocal(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Parse a datetime-local string as if it were Israel time, return UTC Date */
function parseIsraelLocalToUtc(s: string): Date {
  // s is "YYYY-MM-DDTHH:mm" treated as Israel time
  const localDate = new Date(s); // browser parses as local — we need to un-offset and apply Israel
  // s has no timezone, new Date(s) gives browser local time; extract components literally
  const [datePart, timePart] = s.split('T');
  const [y, mo, d] = datePart.split('-').map(Number);
  const [h, m] = timePart.split(':').map(Number);
  // Treat as Israel time (UTC+3)
  const israelMs = Date.UTC(y, mo - 1, d, h, m) - ISRAEL_OFFSET_HOURS * 60 * 60 * 1000;
  return new Date(israelMs);
}

/** Default: tomorrow at 9 AM Israel time */
function defaultIsraelTime(): string {
  const now = new Date();
  const israelNow = toIsraelTime(now);
  const tomorrow = new Date(israelNow);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(9, 0, 0, 0);
  return toDatetimeLocal(tomorrow);
}

const PRESETS = [
  { label: '9 AM Israel', hours: 9, minuteOffset: 0 },
  { label: '12 PM Israel', hours: 12, minuteOffset: 0 },
  { label: '6 PM Israel', hours: 18, minuteOffset: 0 },
];

export default function SuggestionCard({ text, index, language, contactId }: Props) {
  const [copied, setCopied] = useState(false);
  const [showScheduler, setShowScheduler] = useState(false);
  const [israelDatetime, setIsraelDatetime] = useState(defaultIsraelTime);
  const [scheduling, setScheduling] = useState(false);
  const [scheduled, setScheduled] = useState(false);
  const isHebrew = language === 'he';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const el = document.createElement('textarea');
      el.value = text;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const utcDate = parseIsraelLocalToUtc(israelDatetime);
  const localDisplay = utcDate.toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  });

  const handlePreset = (hours: number) => {
    const now = new Date();
    const israelNow = toIsraelTime(now);
    const target = new Date(israelNow);
    target.setDate(target.getDate() + 1);
    target.setHours(hours, 0, 0, 0);
    setIsraelDatetime(toDatetimeLocal(target));
  };

  const handleSchedule = async () => {
    setScheduling(true);
    try {
      await api.scheduleMessage(contactId, text, utcDate.toISOString());
      setScheduled(true);
      setShowScheduler(false);
      setTimeout(() => setScheduled(false), 3000);
    } catch (e) {
      alert('Failed to schedule: ' + (e instanceof Error ? e.message : String(e)));
    } finally {
      setScheduling(false);
    }
  };

  return (
    <div className="flex flex-col gap-1.5">
      <div
        className={clsx(
          'suggestion-card border rounded-xl px-4 py-3 flex items-start justify-between gap-3',
          TONE_COLORS[index] || TONE_COLORS[2]
        )}
        dir={isHebrew ? 'rtl' : 'ltr'}
      >
        <div className="flex-1 min-w-0">
          <span
            className={clsx(
              'inline-block text-xs font-semibold px-2 py-0.5 rounded-full mb-1.5',
              TONE_BADGE[index] || TONE_BADGE[2]
            )}
          >
            {TONE_LABELS[index] || `Option ${index + 1}`}
          </span>
          <p className={clsx('text-sm text-gray-800 break-words', isHebrew && 'font-hebrew')}>
            {text}
          </p>
        </div>
        <div className="flex flex-col gap-1 flex-shrink-0">
          <button
            onClick={handleCopy}
            className={clsx(
              'text-xs font-semibold px-3 py-1.5 rounded-lg transition-all',
              copied
                ? 'bg-green-500 text-white'
                : 'bg-white text-gray-600 hover:bg-gray-100 border border-gray-200'
            )}
            aria-label="Copy suggestion to clipboard"
          >
            {copied ? '✓ Copied' : 'Copy'}
          </button>
          <button
            onClick={() => setShowScheduler((v) => !v)}
            className={clsx(
              'text-xs font-semibold px-3 py-1.5 rounded-lg transition-all',
              scheduled
                ? 'bg-green-500 text-white'
                : showScheduler
                ? 'bg-orange-100 text-orange-700 border border-orange-200'
                : 'bg-white text-gray-600 hover:bg-gray-100 border border-gray-200'
            )}
            aria-label="Schedule this message"
          >
            {scheduled ? '✓ Scheduled' : '🕐 Send Later'}
          </button>
        </div>
      </div>

      {showScheduler && (
        <div className="border border-orange-200 bg-orange-50 rounded-xl px-4 py-3 flex flex-col gap-3">
          <p className="text-xs font-semibold text-orange-700 uppercase tracking-wide">
            Schedule Send
          </p>

          {/* Presets */}
          <div className="flex gap-2 flex-wrap">
            {PRESETS.map((p) => (
              <button
                key={p.label}
                onClick={() => handlePreset(p.hours)}
                className="text-xs px-2.5 py-1 rounded-full bg-white border border-orange-200 text-orange-700 hover:bg-orange-100 transition"
              >
                {p.label}
              </button>
            ))}
          </div>

          {/* Israel time picker */}
          <div className="flex flex-col gap-1">
            <label className="text-xs text-gray-500">
              Send time (Israel · GMT+3)
            </label>
            <input
              type="datetime-local"
              value={israelDatetime}
              onChange={(e) => setIsraelDatetime(e.target.value)}
              className="text-sm border border-gray-300 rounded-lg px-3 py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-orange-300"
            />
          </div>

          {/* Your local time preview */}
          <p className="text-xs text-gray-500">
            Your local time: <span className="font-medium text-gray-700">{localDisplay}</span>
          </p>

          <button
            onClick={handleSchedule}
            disabled={scheduling}
            className="text-sm font-semibold px-4 py-2 rounded-lg bg-orange-500 text-white hover:bg-orange-600 disabled:opacity-50 transition"
          >
            {scheduling ? 'Scheduling…' : 'Confirm Schedule'}
          </button>
        </div>
      )}
    </div>
  );
}
