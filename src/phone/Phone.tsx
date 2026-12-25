import { useEffect, useState } from 'react';
import { joinSecret } from '../../shared/join.ts';
import { Game } from './Game.tsx';
import { JoinSheet, PairSheet } from './Pair.tsx';
import { Setup } from './Setup.tsx';
import { keepAwake } from '../ui/wake.ts';
import { store, useStore } from './store.ts';

let started = false;

/**
 * iOS draws the keyboard over the page without resizing it. These variables track what is really
 * visible, so that search and sheets stay above the keyboard in either orientation.
 */
function trackKeyboard() {
  const v = window.visualViewport;
  if (!v) return;
  const root = document.documentElement;
  const update = () => {
    const typing = /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName ?? '');
    root.style.setProperty('--vh', `${v.height}px`);
    root.style.setProperty('--vt', `${v.offsetTop}px`);
    root.classList.toggle('keyboard', typing && v.height < root.clientHeight * 0.8);
  };
  update();
  for (const event of ['resize', 'scroll']) v.addEventListener(event, update);
  document.addEventListener('focusin', update);
  document.addEventListener('focusout', () => setTimeout(update, 50));
}

export function Phone({ justChosen }: { justChosen: boolean }) {
  const [joining, setJoining] = useState(() => joinSecret(location.hash));
  const [showCode, setShowCode] = useState(justChosen);
  const { loaded, session, superseded, saveFailed, toast } = useStore();

  // The board's code needs a room, which otherwise waits for the first game.
  useEffect(() => { if (loaded && showCode) store.sync.kick(); }, [loaded, showCode]);

  // The phone has to be awake to apply the iPad's touches.
  const awake = !!session.game && !!session.pairing?.table && !superseded;
  useEffect(() => (awake ? keepAwake() : undefined), [awake]);

  useEffect(() => {
    if (started) return;
    started = true;
    trackKeyboard();
    store.claimTab();
    void store.load();
    window.addEventListener('hashchange', () => { if (joinSecret(location.hash)) setJoining(joinSecret(location.hash)); });
    const wake = () => { if (document.visibilityState === 'visible' && store.view.session.game) store.connect(); };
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
      {session.game ? <Game /> : <Setup onConnect={() => setShowCode(true)} />}
      {joining ? <JoinSheet key={joining} secret={joining} onClose={() => { history.replaceState(null, '', '/'); setJoining(''); }} />
        : showCode && <PairSheet first onClose={() => setShowCode(false)} />}
      {toast && <div className="toast" role="status" key={toast.id}>{toast.text}</div>}
    </>
  );
}
