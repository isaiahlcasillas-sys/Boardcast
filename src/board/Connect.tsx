import { useEffect, useState } from 'react';
import { isBoardLink } from '../../shared/join.ts';
import { boardSecret, linkHash, switchTo } from '../device.ts';
import { LocalWarning, Qr } from '../ui/Qr.tsx';
import { keepAwake } from '../ui/wake.ts';

/** Shown until this device has a working board link: a code for the phone, which then sends the link here. */
export function Connect({ title }: { title: string }) {
  const [secret] = useState(boardSecret);
  const [text, setText] = useState('');
  const [offline, setOffline] = useState(false);
  const hash = linkHash(text);

  useEffect(() => keepAwake(), []);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const ask = async () => {
      try {
        const res = await fetch('/api/join', { cache: 'no-store', referrerPolicy: 'no-referrer', credentials: 'omit', headers: { Authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(5000) });
        const link: unknown = res.ok ? (await res.json()).link : null;
        if (stopped) return;
        setOffline(!res.ok);
        // The page reloads when the part after "#" changes. An old link can come back only if it is what's failing.
        if (isBoardLink(link) && link !== location.hash) { location.hash = link; return; }
      } catch { if (!stopped) setOffline(true); }
      if (!stopped) timer = setTimeout(ask, 1200);
    };
    void ask();
    return () => { stopped = true; clearTimeout(timer); };
  }, [secret]);

  return (
    <main className="notice connect">
      <h1>{title}</h1>
      <p>Scan this with your iPhone’s Camera app. The iPhone becomes your hand and connects to this board.</p>
      <Qr text={`${location.origin}/#join.${secret}`} alt="QR code that connects a phone to this board" />
      <LocalWarning />
      <p role="status">{offline ? 'The server can’t be reached. Trying again…' : 'Waiting for the phone…'}</p>
      <details>
        <summary>Paste a link instead</summary>
        <label htmlFor="board-link">Board link from the phone</label>
        <input id="board-link" value={text} onChange={(e) => setText(e.target.value)} placeholder={`${location.origin}/board#…`} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
        {text.trim() && !hash && <p role="status">That isn’t a complete board link.</p>}
        <button className="primary" disabled={!hash} onClick={() => { location.hash = hash; }}>Open board</button>
      </details>
      <button onClick={() => switchTo('hand')}>Use this device for my hand instead</button>
    </main>
  );
}
