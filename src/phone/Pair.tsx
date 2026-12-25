import qrcode from 'qrcode-generator';
import { useMemo, useRef, useState } from 'react';
import { Sheet } from '../ui/Sheet.tsx';
import type { SyncStatus } from './sync.ts';
import { store, useStore } from './store.ts';

export const STATUS: Record<SyncStatus, { short: string; long: string }> = {
  connecting: { short: 'Connecting', long: 'Creating the board room on the server…' },
  synced: { short: 'Synced', long: 'The iPad board has your latest changes.' },
  sending: { short: 'Sending', long: 'Sending your latest change…' },
  offline: { short: 'Offline', long: 'The server can’t be reached. Keep playing. Everything is saved here, and the latest board is sent when the connection returns.' },
  restoring: { short: 'Restoring', long: 'The server restarted and lost the room. Restoring the same board link and sending the board again…' },
  rejected: { short: 'Problem', long: 'The server refused this board update. If this doesn’t clear, make a new board link below.' },
};

async function copy(text: string, field: HTMLInputElement | null): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Safari only offers the clipboard API over HTTPS; home Wi-Fi uses plain HTTP.
    if (!field) return false;
    field.focus();
    field.setSelectionRange(0, text.length);
    return document.execCommand('copy');
  }
}

export function PairSheet({ onClose }: { onClose: () => void }) {
  const { session, status } = useStore();
  const [message, setMessage] = useState('');
  const [replacing, setReplacing] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const p = session.pairing;
  // The credential sits after "#", which browsers never send to a server or in a referrer.
  const link = p ? `${location.origin}/board#${p.id}.${p.viewer}` : '';
  const qr = useMemo(() => {
    if (!link) return '';
    const code = qrcode(0, 'M');
    code.addData(link);
    code.make();
    return code.createDataURL(6, 12);
  }, [link]);
  const local = ['localhost', '127.0.0.1'].includes(location.hostname);

  return (
    <Sheet title="iPad board" onClose={onClose}>
      <p className={`status-line ${status}`}>{STATUS[status].long}</p>
      {local && <p className="panel warn">You opened this as “{location.hostname}”, so the link only works on this computer. Open the LAN address the server printed instead.</p>}
      {p ? (
        <>
          <a className="button primary" href={link} target="_blank" rel="noreferrer">Open board</a>
          <button className="primary" onClick={async () => setMessage(await copy(link, field.current) ? 'Board link copied' : 'Press and hold the link below to copy it')}>Copy board link</button>
          {'share' in navigator && <button onClick={() => void navigator.share({ url: link }).catch(() => {})}>Share to iPad (AirDrop, Messages)</button>}
          <p role="status" className="hint">{message}</p>
          <input ref={field} aria-label="Board link" readOnly value={link} onFocus={(e) => e.target.select()} />
          <img className="qr" src={qr} alt="QR code for the board link" />
          <p className="hint">Or point the iPad camera at the code. The link can only view this board.</p>
          {replacing
            ? <div className="panel warn"><p>The current iPad link will stop working.</p><button onClick={() => { setReplacing(false); void store.newBoardLink(); }}>Replace board link</button></div>
            : <button onClick={() => setReplacing(true)}>Make a new board link…</button>}
        </>
      ) : <p>The link appears here as soon as the server answers.</p>}
    </Sheet>
  );
}
