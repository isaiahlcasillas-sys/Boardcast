import { useRef, useState } from 'react';
import { LocalWarning, Qr } from '../ui/Qr.tsx';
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

/** Opened by scanning the code on a board. */
export function JoinSheet({ secret, onClose }: { secret: string; onClose: () => void }) {
  const [state, setState] = useState<'ask' | 'busy' | 'failed'>('ask');
  const connect = async (table: boolean) => {
    setState('busy');
    if (!await store.joinBoard(secret, table)) return setState('failed');
    store.sync.kick();
    if (store.view.session.game) store.toast('Board connected');
    onClose();
  };
  const busy = state === 'busy';
  return (
    <Sheet title="Connect this board?" onClose={onClose}>
      <p>This phone is your hand. The screen you scanned will show your battlefield, never your hand or library.</p>
      <button className="primary" disabled={busy} onClick={() => void connect(true)}>{busy ? 'Connecting…' : 'Connect with table controls'}</button>
      <p className="hint">For your own iPad: tap, untap and change counters there.</p>
      <button disabled={busy} onClick={() => void connect(false)}>Connect view only</button>
      {state === 'failed' && <p className="panel warn" role="alert">The server couldn’t be reached. Check the connection and try again.</p>}
    </Sheet>
  );
}

export function PairSheet({ onClose, first = false }: { onClose: () => void; /** Right after choosing "Hand", before there is a game. */ first?: boolean }) {
  const { session, status, boardOn } = useStore();
  const [which, setWhich] = useState<'view' | 'table'>(session.pairing?.table ? 'table' : 'view');
  const [replacing, setReplacing] = useState(false);
  const p = session.pairing;
  // Credentials sit after "#", which browsers never send to a server or in a referrer.
  const view = p ? `${location.origin}/board#${p.id}.${p.viewer}` : '';

  return (
    <Sheet title={first ? 'Connect the board' : 'iPad board'} onClose={onClose} footer={first && <button className="primary wide" onClick={onClose}>Continue to my deck</button>}>
      {boardOn && !session.game ? <p className="status-line synced" role="status"><b>✓ Board connected.</b> Continue to your deck and start a game to fill it.</p>
        : session.game || status !== 'synced' ? <p className={`status-line ${status}`}>{STATUS[status].long}</p> : <p>Scan this with your iPad’s Camera app. Your battlefield appears there once you start a game.</p>}
      <LocalWarning />
      {p ? (
        <>
          <div className="row">
            <button aria-pressed={which === 'view'} onClick={() => setWhich('view')}>View only</button>
            <button aria-pressed={which === 'table'} onClick={() => setWhich('table')}>Table controls</button>
          </div>
          {which === 'view' && <LinkShare first={first} key={view} link={view} name="board" hint="Anyone with this link can look, and can’t change anything." />}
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
              <LinkShare first={first} key={p.table} link={`${view}.${p.table}`} name="table" hint="Keep this link to your own iPad. Give others the view-only one." />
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

function LinkShare({ link, name, hint, first }: { first: boolean; link: string; name: 'board' | 'table'; hint: string }) {
  const [message, setMessage] = useState('');
  const field = useRef<HTMLInputElement>(null);
  return (
    <div className="share">
      <Qr text={link} alt={`QR code for the ${name} link`} />
      <div>
        <button className="primary" onClick={async () => setMessage(await copy(link, field.current) ? `${name === 'board' ? 'Board' : 'Table'} link copied` : 'Press and hold the link below to copy it')}>Copy {name} link</button>
        {'share' in navigator && <button onClick={() => void navigator.share({ url: link }).catch(() => {})}>Share to iPad</button>}
        <p role="status" className="hint">{message || hint}</p>
        {!first && <a className="button" href={link} target="_blank" rel="noreferrer">Open the board on this device</a>}
        <input ref={field} aria-label={name === 'board' ? 'Board link' : 'Table link'} readOnly value={link} onFocus={(e) => e.target.select()} />
      </div>
    </div>
  );
}
