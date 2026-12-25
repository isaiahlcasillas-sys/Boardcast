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
  const [which, setWhich] = useState<'view' | 'table'>(session.pairing?.table ? 'table' : 'view');
  const [replacing, setReplacing] = useState(false);
  const p = session.pairing;
  // Credentials sit after "#", which browsers never send to a server or in a referrer.
  const view = p ? `${location.origin}/board#${p.id}.${p.viewer}` : '';
  const local = ['localhost', '127.0.0.1'].includes(location.hostname);

  return (
    <Sheet title="iPad board" onClose={onClose}>
      <p className={`status-line ${status}`}>{STATUS[status].long}</p>
      {local && <p className="panel warn">You opened this as “{location.hostname}”, so the link only works on this computer. Open the LAN address the server printed instead.</p>}
      {p ? (
        <>
          <div className="row">
            <button aria-pressed={which === 'view'} onClick={() => setWhich('view')}>View only</button>
            <button aria-pressed={which === 'table'} onClick={() => setWhich('table')}>Table controls</button>
          </div>
          {which === 'view' && <LinkShare key={view} link={view} name="board" hint="Anyone with this link can look, and can’t change anything." />}
          {which === 'table' && !p.table && (
            <>
              <p>Let your own iPad tap and untap permanents and change counters. Each touch goes to this phone, which applies it and can undo it.</p>
              <p className="hint">It can’t see your hand or library, or cast, draw or move cards.</p>
              <button className="primary" onClick={() => store.setTableControls(true)}>Enable table controls</button>
            </>
          )}
          {which === 'table' && p.table && (
            <>
              <p><b>Table controls are on.</b> Scan this with your iPad, even if it already shows the board.</p>
              <LinkShare key={p.table} link={`${view}.${p.table}`} name="table" hint="Keep this link to your own iPad. Give others the view-only one." />
              <p className="hint">{window.isSecureContext ? 'This phone stays awake while Boardcast is open. Don’t lock it, or the iPad’s touches can’t be applied.' : 'Set this phone’s Auto-Lock to Never while you play. If it sleeps, the iPad’s touches can’t be applied.'}</p>
              <button onClick={() => store.setTableControls(false)}>Turn off table controls</button>
            </>
          )}
          {replacing
            ? <div className="panel warn"><p>Every current iPad link will stop working.</p><button onClick={() => { setReplacing(false); void store.newBoardLink(); }}>Replace board links</button></div>
            : <button onClick={() => setReplacing(true)}>Make a new board link…</button>}
        </>
      ) : <p>The link appears here as soon as the server answers.</p>}
    </Sheet>
  );
}

function LinkShare({ link, name, hint }: { link: string; name: 'board' | 'table'; hint: string }) {
  const [message, setMessage] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const qr = useMemo(() => {
    const code = qrcode(0, 'M');
    code.addData(link);
    code.make();
    return code.createDataURL(6, 12);
  }, [link]);
  return (
    <div className="share">
      <img className="qr" src={qr} alt={`QR code for the ${name} link`} />
      <div>
        <a className="button primary" href={link} target="_blank" rel="noreferrer">Open board</a>
        <button className="primary" onClick={async () => setMessage(await copy(link, field.current) ? `${name === 'board' ? 'Board' : 'Table'} link copied` : 'Press and hold the link below to copy it')}>Copy {name} link</button>
        {'share' in navigator && <button onClick={() => void navigator.share({ url: link }).catch(() => {})}>Share to iPad</button>}
        <p role="status" className="hint">{message || hint}</p>
        <input ref={field} aria-label={name === 'board' ? 'Board link' : 'Table link'} readOnly value={link} onFocus={(e) => e.target.select()} />
      </div>
    </div>
  );
}
