'use client';
// Last-resort screen if the root layout itself fails. It brings its own <html>, so styles are inline.
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, fontFamily: '-apple-system, system-ui, sans-serif', background: '#0b0d12', color: '#f4f6fa', display: 'grid', placeItems: 'center', minHeight: '100dvh', textAlign: 'center', padding: 24 }}>
        <div>
          <h2>Something went wrong</h2>
          <p style={{ opacity: .7 }}>The app hit an unexpected error.</p>
          <button onClick={reset} style={{ font: 'inherit', padding: '10px 18px', borderRadius: 99, border: 0, background: '#0a84ff', color: '#fff' }}>Try again</button>
        </div>
      </body>
    </html>
  );
}
