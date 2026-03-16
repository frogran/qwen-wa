export default function EmptyState() {
  return (
    <div className="text-center text-gray-400 max-w-xs">
      <div className="text-6xl mb-4">💬</div>
      <h2 className="text-xl font-semibold text-gray-600 mb-2">Qwen-WA</h2>
      <p className="text-sm">
        Select a conversation from the sidebar to view messages and AI-generated reply suggestions.
      </p>
      <p className="text-xs mt-4 text-gray-300">
        Suggestions are generated locally using Qwen3.5-9B via MLX.
      </p>
    </div>
  );
}
