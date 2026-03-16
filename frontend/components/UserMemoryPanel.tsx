'use client';

import { UserProfile } from '@/lib/api';

interface Props {
  profile: UserProfile | null;
}

export default function UserMemoryPanel({ profile }: Props) {
  if (!profile || profile.total_messages_analyzed === 0) {
    return (
      <div className="w-72 border-l border-gray-200 bg-white overflow-y-auto flex flex-col">
        <div className="px-4 py-3 border-b border-gray-100">
          <h3 className="font-semibold text-gray-700 text-sm">About Me</h3>
          <p className="text-xs text-gray-400">Shared memory across all chats</p>
        </div>
        <div className="flex-1 flex items-center justify-center p-6 text-center">
          <div>
            <p className="text-3xl mb-2">🤔</p>
            <p className="text-sm text-gray-500 font-medium">Still learning…</p>
            <p className="text-xs text-gray-400 mt-1">
              Send more messages to build your profile
            </p>
          </div>
        </div>
      </div>
    );
  }

  const ws = profile.writing_style || {};
  const facts = profile.about_me || [];
  const themes = profile.conversation_themes || [];

  return (
    <div className="w-72 border-l border-gray-200 bg-white overflow-y-auto flex flex-col">
      <div className="px-4 py-3 border-b border-gray-100">
        <h3 className="font-semibold text-gray-700 text-sm">About Me</h3>
        <p className="text-xs text-gray-400">Shared memory across all chats</p>
      </div>

      <div className="p-4 space-y-5">
        {/* About me facts */}
        <section>
          <h4 className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">
            Known Facts
          </h4>
          {facts.length === 0 ? (
            <p className="text-xs text-gray-400 italic">No facts yet</p>
          ) : (
            <ul className="space-y-1">
              {facts.map((fact, i) => (
                <li key={i} className="flex items-start gap-2 text-xs text-gray-700">
                  <span className="text-wa-teal mt-0.5">•</span>
                  <span>{fact}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Writing style */}
        <section>
          <h4 className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">
            My Writing Style
          </h4>
          <div className="grid grid-cols-2 gap-2">
            {[
              { label: 'Tone', value: ws.tone },
              { label: 'Formality', value: ws.formality },
              { label: 'Emoji use', value: ws.emoji_use },
              { label: 'Length', value: ws.avg_length },
            ].map(({ label, value }) => (
              <div key={label} className="bg-gray-50 rounded-lg px-2.5 py-2">
                <p className="text-xs text-gray-400">{label}</p>
                <p className="text-xs font-medium text-gray-700 capitalize">
                  {value || '—'}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* Conversation themes */}
        {themes.length > 0 && (
          <section>
            <h4 className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">
              Topics I Bring Up
            </h4>
            <div className="flex flex-wrap gap-1.5">
              {themes.map((theme, i) => (
                <span
                  key={i}
                  className="text-xs bg-wa-teal/10 text-wa-teal px-2 py-0.5 rounded-full"
                >
                  {theme}
                </span>
              ))}
            </div>
          </section>
        )}
      </div>

      {/* Footer */}
      <div className="mt-auto px-4 py-3 border-t border-gray-100">
        <p className="text-xs text-gray-400 text-center">
          Based on {profile.total_messages_analyzed} messages analyzed
          {profile.last_updated && (
            <> · {new Date(profile.last_updated).toLocaleDateString()}</>
          )}
        </p>
      </div>
    </div>
  );
}
