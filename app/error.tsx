'use client';
import { useEffect } from 'react';

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  return (
    <main style={{ display: 'grid', gap: 12, padding: 24, maxWidth: 520, margin: '12vh auto 0', textAlign: 'center' }}>
      <h2>Something went wrong</h2>
      <p>{error.message || 'An unexpected error happened.'} Your files were not uploaded.</p>
      <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
        <button className="chip chipbtn" onClick={reset}>Try again</button>
        <button className="chip chipbtn" onClick={() => { try { sessionStorage.clear(); } catch {} location.href = '/'; }}>Reload app</button>
      </div>
    </main>
  );
}
