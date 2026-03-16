'use client';

import { ContactProfile } from '@/lib/api';

interface Props {
  profile: ContactProfile;
}

const STYLE_FIELDS: [keyof ContactProfile['writing_style'], string][] = [
  ['tone', 'Tone'],
  ['formality', 'Formality'],
  ['emoji_use', 'Emoji use'],
  ['avg_length', 'Avg length'],
];

export default function ContactProfilePanel({ profile }: Props) {
  return (
    <div className="w-72 border-l border-gray-200 bg-white overflow-y-auto p-4 flex-shrink-0">
      <h2 className="font-semibold text-gray-800 mb-4">Contact Profile</h2>

      {/* Basic info */}
      <div className="mb-4">
        <div className="text-lg font-bold text-gray-900">{profile.name || profile.id}</div>
        <div className="text-sm text-gray-500 capitalize">{profile.relationship}</div>
        <div className="text-xs text-gray-400 mt-0.5">
          Language: {profile.language_pref === 'he' ? '🇮🇱 Hebrew' : profile.language_pref === 'mixed' ? '🌐 Mixed' : '🇬🇧 English'}
        </div>
      </div>

      {/* Writing style */}
      {profile.writing_style && (
        <div className="mb-4">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-2">
            Writing Style
          </h3>
          <div className="space-y-1.5">
            {STYLE_FIELDS.map(([field, label]) => (
              profile.writing_style[field] ? (
                <div key={field} className="flex justify-between text-sm">
                  <span className="text-gray-500">{label}</span>
                  <span className="font-medium text-gray-800 capitalize">
                    {String(profile.writing_style[field]).replace(/_/g, ' ')}
                  </span>
                </div>
              ) : null
            ))}
          </div>
        </div>
      )}

      {/* Key facts */}
      {profile.key_facts && profile.key_facts.length > 0 && (
        <div className="mb-4">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-2">
            Key Facts
          </h3>
          <ul className="space-y-1">
            {profile.key_facts.map((fact, i) => (
              <li key={i} className="text-sm text-gray-700 flex items-start gap-1.5">
                <span className="text-wa-green mt-0.5">•</span>
                {fact}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Recent topics */}
      {profile.recent_topics && profile.recent_topics.length > 0 && (
        <div className="mb-4">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-2">
            Recent Topics
          </h3>
          <div className="flex flex-wrap gap-1.5">
            {profile.recent_topics.map((topic, i) => (
              <span
                key={i}
                className="text-xs bg-gray-100 text-gray-700 px-2 py-1 rounded-full"
              >
                {topic}
              </span>
            ))}
          </div>
        </div>
      )}

      {profile.last_updated && (
        <p className="text-xs text-gray-400 mt-4">
          Last updated: {new Date(profile.last_updated).toLocaleDateString()}
        </p>
      )}
    </div>
  );
}
