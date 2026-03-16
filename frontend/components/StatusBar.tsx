'use client';

import clsx from 'clsx';

interface Props {
  bridgeOk: boolean | null;
  llmReady: boolean;
  llmLoading: boolean;
  wsConnected: boolean;
}

function Indicator({ ok, label }: { ok: boolean | null; label: string }) {
  return (
    <div className="flex items-center gap-1.5 text-xs">
      <span
        className={clsx(
          'w-2 h-2 rounded-full',
          ok === null ? 'bg-gray-400' : ok ? 'bg-green-400' : 'bg-red-400'
        )}
      />
      <span className={clsx(ok ? 'text-green-200' : 'text-red-300')}>{label}</span>
    </div>
  );
}

export default function StatusBar({ bridgeOk, llmReady, llmLoading, wsConnected }: Props) {
  const llmLabel = llmLoading ? 'LLM loading…' : llmReady ? 'LLM ready' : 'LLM offline';

  return (
    <div className="bg-wa-teal text-white px-4 py-1.5 flex items-center gap-4 text-xs border-b border-wa-green-dark">
      <span className="font-semibold text-white/80 mr-2">Status</span>
      <Indicator ok={bridgeOk} label={bridgeOk ? 'Bridge connected' : bridgeOk === false ? 'Bridge offline' : 'Bridge unknown'} />
      <Indicator ok={llmReady} label={llmLabel} />
      <Indicator ok={wsConnected} label={wsConnected ? 'Live' : 'Reconnecting…'} />

      {llmLoading && (
        <span className="ml-auto text-yellow-300 animate-pulse text-xs">
          Loading Qwen3.5-9B model…
        </span>
      )}
      {bridgeOk === false && (
        <span className="ml-auto text-red-300 text-xs">
          Start the bridge: <code className="bg-black/20 px-1 rounded">cd bridge && node index.js</code>
        </span>
      )}
    </div>
  );
}
