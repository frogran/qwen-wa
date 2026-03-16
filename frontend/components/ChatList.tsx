'use client';

import { formatDistanceToNow } from 'date-fns';
import { ChatSummary } from '@/lib/api';
import clsx from 'clsx';

interface Props {
  chats: ChatSummary[];
  activeId?: string;
}

export default function ChatList({ chats, activeId }: Props) {
  return (
    <ul className="divide-y divide-gray-100">
      {chats.map((chat) => (
        <li key={chat.id}>
          <a
            href={`/chat/${encodeURIComponent(chat.id)}`}
            className={clsx(
              'flex items-center gap-3 px-4 py-3 hover:bg-gray-50 transition-colors',
              activeId === chat.id && 'bg-gray-100 border-l-4 border-wa-green'
            )}
          >
            {/* Avatar */}
            <div className="flex-shrink-0 w-10 h-10 rounded-full bg-wa-green-dark flex items-center justify-center text-white font-semibold text-sm">
              {(chat.name || '?')[0].toUpperCase()}
            </div>

            {/* Info */}
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between">
                <p className="font-medium text-sm text-gray-900 truncate">{chat.name || chat.id}</p>
                {chat.last_message && (
                  <p className="text-xs text-gray-400 flex-shrink-0 ml-2">
                    {formatDistanceToNow(new Date(chat.last_message.timestamp), { addSuffix: false })}
                  </p>
                )}
              </div>
              <div className="flex items-center justify-between mt-0.5">
                <p className="text-xs text-gray-500 truncate">
                  {chat.last_message
                    ? (chat.last_message.from_me ? 'You: ' : '') + chat.last_message.body
                    : 'No messages'}
                </p>
                {chat.unread_count > 0 && (
                  <span className="flex-shrink-0 ml-2 bg-wa-green text-white text-xs font-bold rounded-full w-5 h-5 flex items-center justify-center">
                    {chat.unread_count > 9 ? '9+' : chat.unread_count}
                  </span>
                )}
              </div>
            </div>
          </a>
        </li>
      ))}
    </ul>
  );
}
