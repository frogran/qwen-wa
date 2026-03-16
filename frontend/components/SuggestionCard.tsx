'use client';

import { useState } from 'react';
import clsx from 'clsx';

interface Props {
  text: string;
  index: number;
  language: string;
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

export default function SuggestionCard({ text, index, language }: Props) {
  const [copied, setCopied] = useState(false);
  const isHebrew = language === 'he';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (e) {
      // Fallback for non-secure contexts
      const el = document.createElement('textarea');
      el.value = text;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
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
      <button
        onClick={handleCopy}
        className={clsx(
          'flex-shrink-0 text-xs font-semibold px-3 py-1.5 rounded-lg transition-all',
          copied
            ? 'bg-green-500 text-white'
            : 'bg-white text-gray-600 hover:bg-gray-100 border border-gray-200'
        )}
        aria-label="Copy suggestion to clipboard"
      >
        {copied ? '✓ Copied' : 'Copy'}
      </button>
    </div>
  );
}
