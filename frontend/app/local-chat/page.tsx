'use client';

import { useEffect, useRef, useState } from 'react';

const BACKEND = process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:8000';

interface Message {
  role: 'user' | 'assistant';
  content: string;
  streaming?: boolean;
}

export default function LocalChatPage() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [thinking, setThinking] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const send = async () => {
    const text = input.trim();
    if (!text || streaming) return;

    const userMsg: Message = { role: 'user', content: text };
    const history = [...messages, userMsg];
    setMessages([...history, { role: 'assistant', content: '', streaming: true }]);
    setInput('');
    setStreaming(true);

    try {
      const res = await fetch(`${BACKEND}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: history.map(({ role, content }) => ({ role, content })),
          thinking,
        }),
      });

      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let assistantText = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        const lines = decoder.decode(value).split('\n');
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          const payload = line.slice(6);
          if (payload === '[DONE]') break;
          try {
            const parsed = JSON.parse(payload);
            if (parsed.error) throw new Error(parsed.error);
            assistantText += parsed.text || '';
            setMessages([
              ...history,
              { role: 'assistant', content: assistantText, streaming: true },
            ]);
          } catch {}
        }
      }

      setMessages([...history, { role: 'assistant', content: assistantText }]);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      setMessages([...history, { role: 'assistant', content: `⚠️ Error: ${msg}` }]);
    } finally {
      setStreaming(false);
    }
  };

  const handleKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  };

  return (
    <div className="flex flex-col h-screen bg-gray-50">
      {/* Header */}
      <div className="bg-wa-header text-white px-5 py-3 flex items-center justify-between shadow-sm">
        <div>
          <h1 className="font-semibold text-lg">Qwen3.5-9B — Local Chat</h1>
          <p className="text-xs text-green-200">Running on-device · mlx-lm</p>
        </div>
        <div className="flex items-center gap-3 text-sm">
          <label className="flex items-center gap-2 cursor-pointer select-none">
            <div
              onClick={() => setThinking((v) => !v)}
              className={`w-10 h-5 rounded-full transition-colors relative ${thinking ? 'bg-yellow-400' : 'bg-white/30'}`}
            >
              <div className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${thinking ? 'translate-x-5' : 'translate-x-0.5'}`} />
            </div>
            <span className={thinking ? 'text-yellow-300' : 'text-white/70'}>
              {thinking ? '🧠 Thinking on' : 'Thinking off'}
            </span>
          </label>
          <a href="/" className="text-white/70 hover:text-white transition text-xs underline">
            ← Back to WhatsApp
          </a>
        </div>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4 max-w-3xl w-full mx-auto">
        {messages.length === 0 && (
          <div className="text-center text-gray-400 mt-16">
            <p className="text-4xl mb-3">🤖</p>
            <p className="font-medium text-gray-500">Chat with Qwen3.5-9B locally</p>
            <p className="text-sm mt-1">Runs entirely on your Mac — no internet required</p>
            <div className="mt-6 grid grid-cols-2 gap-2 text-left max-w-md mx-auto">
              {[
                'What are you capable of?',
                'Explain quantum entanglement simply',
                'Write a short poem about Tel Aviv',
                'What\'s 17 × 23?',
              ].map((s) => (
                <button
                  key={s}
                  onClick={() => setInput(s)}
                  className="text-xs bg-white border border-gray-200 rounded-xl p-3 text-gray-600 hover:border-wa-teal hover:text-wa-teal transition text-left"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((msg, i) => (
          <div key={i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            {msg.role === 'assistant' && (
              <div className="w-7 h-7 rounded-full bg-wa-teal text-white text-xs flex items-center justify-center mr-2 mt-1 flex-shrink-0">
                Q
              </div>
            )}
            <div
              className={`max-w-[75%] rounded-2xl px-4 py-2.5 text-sm whitespace-pre-wrap leading-relaxed ${
                msg.role === 'user'
                  ? 'bg-wa-teal text-white rounded-tr-sm'
                  : 'bg-white border border-gray-100 text-gray-800 rounded-tl-sm shadow-sm'
              }`}
            >
              {msg.content}
              {msg.streaming && (
                <span className="inline-block w-1.5 h-4 bg-current opacity-70 ml-0.5 animate-pulse align-middle" />
              )}
            </div>
          </div>
        ))}
        <div ref={bottomRef} />
      </div>

      {/* Input */}
      <div className="border-t border-gray-200 bg-white px-4 py-3">
        <div className="max-w-3xl mx-auto flex gap-2 items-end">
          <textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKey}
            placeholder="Message Qwen… (Enter to send, Shift+Enter for newline)"
            rows={1}
            disabled={streaming}
            className="flex-1 resize-none rounded-xl border border-gray-200 px-4 py-2.5 text-sm focus:outline-none focus:border-wa-teal disabled:opacity-50 max-h-32 overflow-y-auto"
            style={{ lineHeight: '1.5' }}
          />
          <button
            onClick={send}
            disabled={!input.trim() || streaming}
            className="bg-wa-teal text-white rounded-xl px-4 py-2.5 text-sm font-medium hover:bg-wa-teal/90 disabled:opacity-40 disabled:cursor-not-allowed transition flex-shrink-0"
          >
            {streaming ? '…' : 'Send'}
          </button>
        </div>
        <p className="text-center text-xs text-gray-400 mt-1.5">
          {streaming ? 'Generating…' : 'Enter ↵ to send · Shift+Enter for newline'}
        </p>
      </div>
    </div>
  );
}
