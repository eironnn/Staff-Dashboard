// Instant shell feedback while the server hydrates live data: a quiet
// skeleton in brand tones instead of a blank wait (perceived speed).
export default function Loading() {
  return (
    <div aria-busy="true" aria-label="Loading" className="animate-pulse">
      <div className="h-8 w-56 max-w-full rounded-xl" style={{ background: 'var(--surface-2, #f3e7da)' }} />
      <div className="mt-3 h-4 w-80 max-w-full rounded-lg" style={{ background: 'var(--surface-2, #f3e7da)' }} />
      <div className="mt-8 grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-28 rounded-2xl" style={{ background: 'var(--surface-2, #f3e7da)' }} />
        ))}
      </div>
      <div className="mt-6 space-y-3">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="h-16 rounded-2xl" style={{ background: 'var(--surface-2, #f3e7da)' }} />
        ))}
      </div>
    </div>
  );
}
