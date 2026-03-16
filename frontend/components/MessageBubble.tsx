'use client';

import { Message } from '@/lib/api';
import { format } from 'date-fns';
import clsx from 'clsx';

interface Props {
  message: Message;
}

export default function MessageBubble({ message }: Props) {
  const isOut = message.direction === 'out';
  const isHebrew = message.language === 'he';

  const time = (() => {
    try {
      return format(new Date(message.timestamp), 'HH:mm');
    } catch {
      return '';
    }
  })();

  return (
    <div
      className={clsx(
        'flex',
        isOut ? 'justify-end' : 'justify-start'
      )}
    >
      <div
        className={clsx(
          'max-w-[75%] px-3 py-2 shadow-sm',
          isOut ? 'bubble-out' : 'bubble-in'
        )}
        dir={isHebrew ? 'rtl' : 'ltr'}
      >
        <p
          className={clsx(
            'text-sm break-words',
            isHebrew && 'font-hebrew'
          )}
        >
          {message.body}
        </p>
        <p
          className={clsx(
            'text-xs text-gray-400 mt-0.5',
            isHebrew ? 'text-left' : 'text-right'
          )}
        >
          {time}
          {isOut && (
            <span className="ml-1 text-wa-green-dark">✓✓</span>
          )}
        </p>
      </div>
    </div>
  );
}
