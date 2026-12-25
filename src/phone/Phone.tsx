import { useEffect } from 'react';
import { Game } from './Game.tsx';
import { Setup } from './Setup.tsx';
import { store, useStore } from './store.ts';

let started = false;

export function Phone() {
  const { loaded, session, superseded, saveFailed, toast } = useStore();

  useEffect(() => {
    if (started) return;
    started = true;
    store.claimTab();
    void store.load();
    const wake = () => { if (document.visibilityState === 'visible' && store.view.session.game) store.sync.kick(); };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    // The next touch clears a message, so it never hides the button you are reaching for.
    document.addEventListener('pointerdown', store.dismissToast);
    // A page restored from Safari's back/forward cache may hold an outdated game.
    window.addEventListener('pageshow', (e) => { if (e.persisted) location.reload(); });
    void navigator.storage?.persist?.().catch(() => {});
    if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  }, []);

  if (superseded) {
    return (
      <main className="notice">
        <h1>Open in another tab</h1>
        <p>This game is being controlled from a newer tab on this phone. Only one can be in charge.</p>
        <button className="primary" onClick={() => location.reload()}>Use this tab instead</button>
      </main>
    );
  }
  if (!loaded) return <main className="notice"><p>Loading your game…</p></main>;
  return (
    <>
      {saveFailed && <div className="warn-bar" role="alert">This phone isn’t saving the game. Don’t reload. Turn off Private Browsing or free up storage.</div>}
      {session.game ? <Game /> : <Setup />}
      {toast && <div className="toast" role="status" key={toast.id}>{toast.text}</div>}
    </>
  );
}
