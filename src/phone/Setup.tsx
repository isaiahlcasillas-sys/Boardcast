import { useMemo, useRef, useState } from 'react';
import { DEMO_DECK } from '../game/demo.ts';
import { parseCardText, parseDeck, type ParsedLine } from '../game/parse.ts';
import { lookup, suggest, textDef } from '../game/scryfall.ts';
import type { CardDef, DeckEntry } from '../game/types.ts';
import { cardCache } from './db.ts';
import { store, useStore } from './store.ts';

const canLead = (d: CardDef) =>
  (/Legendary/.test(d.faces[0].typeLine) && /Creature|Vehicle|Spacecraft/.test(d.faces[0].typeLine))
  || /can be your commander/i.test(d.faces[0].text) || /Background/.test(d.faces[0].typeLine);

export function Setup() {
  const { session } = useStore();
  const [lines, setLines] = useState<ParsedLine[] | null>(null);
  const [defs, setDefs] = useState(new Map<number, CardDef>());
  const [notes, setNotes] = useState(new Map<number, string>());
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState(false);
  const [commanders, setCommanders] = useState<number[]>([]);

  const resolve = async (targets: ParsedLine[]) => {
    const ready = targets.filter((l) => l.section !== 'excluded' && !l.error);
    if (!ready.length) return;
    setBusy(true);
    const r = await lookup(ready, cardCache);
    setDefs((old) => new Map([...old, ...r.defs]));
    setNotes((old) => new Map([...old, ...r.notes]));
    setOffline(r.offline);
    setBusy(false);
  };
  const start = (text: string) => {
    const parsed = parseDeck(text);
    setLines(parsed);
    setDefs(new Map());
    setNotes(new Map());
    setCommanders(parsed.filter((l) => l.section === 'commander' && !l.error).slice(0, 2).map((l) => l.id));
    void resolve(parsed);
  };

  if (!lines) {
    const last = session.deck;
    return (
      <main className="setup">
        <h1>Boardcast</h1>
        {last.length > 0 && (
          <section className="panel">
            <h2>Last deck</h2>
            <p>{last.filter((e) => e.commander).map((e) => e.def.faces[0].name).join(' and ')}, {last.reduce((n, e) => n + e.qty, 0)} cards</p>
            <button className="primary" onClick={() => store.newGame(last)}>New game with this deck</button>
          </section>
        )}
        <label htmlFor="deck">Paste your deck</label>
        <p className="hint">On Moxfield: Export, then copy as plain text. Printings are kept if they’re included.</p>
        <textarea id="deck" value={session.deckText} onChange={(e) => store.set({ deckText: e.target.value })}
          placeholder={'Commander\n1 Eriette, the Beguiler\n\nDeck\n1 Sol Ring (CMM) 410\n36 Forest'} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
        <button className="primary" disabled={!session.deckText.trim()} onClick={() => start(session.deckText)}>Import deck</button>
        <button onClick={() => { store.set({ deckText: DEMO_DECK }); start(DEMO_DECK); }}>Try the demo deck</button>
      </main>
    );
  }

  const included = lines.filter((l) => l.section !== 'excluded');
  const excluded = lines.filter((l) => l.section === 'excluded');
  const broken = busy ? included.filter((l) => l.error) : included.filter((l) => l.error || !defs.has(l.id));
  const good = included.filter((l) => !l.error && defs.has(l.id));
  const total = included.reduce((n, l) => n + l.qty, 0);
  const update = (next: ParsedLine) => {
    setLines(lines.map((l) => (l.id === next.id ? next : l)));
    if (next.section === 'commander' && !next.error && commanders.length < 2 && !commanders.includes(next.id)) setCommanders([...commanders, next.id]);
    void resolve([next]);
  };
  const remove = (id: number) => {
    setLines(lines.map((l) => (l.id === id ? { ...l, section: 'excluded', heading: 'Removed by you' } : l)));
    setCommanders(commanders.filter((c) => c !== id));
  };
  const asText = (targets: ParsedLine[]) => setDefs(new Map([...defs, ...targets.filter((l) => !l.error).map((l) => [l.id, textDef(l.name)] as const)]));
  const begin = () => store.newGame(good.map((l): DeckEntry => ({ def: defs.get(l.id)!, qty: l.qty, commander: commanders.includes(l.id) })));
  const lookupFailed = broken.filter((l) => !l.error);

  return (
    <main className="setup">
      <h1>Check your deck</h1>
      {busy && <p className="info" role="status">Looking up cards on Scryfall…</p>}
      {offline && !busy && lookupFailed.length > 0 && (
        <section className="panel warn">
          <p>Scryfall couldn’t be reached for {lookupFailed.length} {lookupFailed.length === 1 ? 'line' : 'lines'}. You can still play with plain text cards.</p>
          <button className="primary" onClick={() => void resolve(lookupFailed)}>Try again</button>
          <button onClick={() => asText(lookupFailed)}>Use text cards</button>
        </section>
      )}
      {broken.length > 0 && (
        <section>
          <h2>{broken.length} {broken.length === 1 ? 'line needs' : 'lines need'} correction</h2>
          {broken.map((l) => <Fix key={l.id} line={l} busy={busy} canSuggest={!offline} onChange={update} onRemove={() => remove(l.id)} onText={() => asText([l])} />)}
        </section>
      )}
      {!busy && <CommanderPicker lines={good} defs={defs} chosen={commanders} onChange={setCommanders} />}
      <section>
        <h2>{total} {total === 1 ? 'card' : 'cards'} including commanders</h2>
        {total !== 100 && <p className="panel warn">Commander decks have exactly 100 cards. You can still start with {total}.</p>}
        <details><summary>Show imported cards</summary>
          <ul className="lines">{good.map((l) => (
            <li key={l.id}>{l.qty} {defs.get(l.id)!.name}{defs.get(l.id)!.textOnly && ' (text card)'}{l.error}</li>
          ))}</ul>
        </details>
        {notes.size > 0 && <details open><summary>{notes.size} printing {notes.size === 1 ? 'change' : 'changes'}</summary><ul className="lines">{[...notes].map(([id, n]) => <li key={id}>{n}</li>)}</ul></details>}
        {excluded.length > 0 && (
          <details><summary>{excluded.length} {excluded.length === 1 ? 'line' : 'lines'} not in the deck</summary>
            <ul className="lines">{excluded.map((l) => <li key={l.id}>{l.raw} <em>({l.heading})</em></li>)}</ul>
          </details>
        )}
      </section>
      <div className="setup-actions">
        <button onClick={() => setLines(null)}>Back</button>
        <button className="primary" disabled={busy || broken.length > 0 || commanders.length < 1} onClick={begin}>
          {broken.length ? 'Fix lines to start' : commanders.length < 1 ? 'Pick a commander' : 'Create game'}
        </button>
      </div>
    </main>
  );
}

function Fix({ line, busy, canSuggest, onChange, onRemove, onText }: {
  line: ParsedLine; busy: boolean; canSuggest: boolean; onChange: (l: ParsedLine) => void; onRemove: () => void; onText: () => void;
}) {
  const [text, setText] = useState(line.raw);
  const [idea, setIdea] = useState<string | null>(null);
  const apply = (raw: string) => { setText(raw); setIdea(null); onChange({ ...line, raw, ...parseCardText(raw) }); };
  const find = async () => {
    const name = line.error ? text.replace(/^\d+\s*x?\s*/, '') : line.name;
    setIdea('…');
    setIdea(await suggest(name));
  };
  return (
    <div className="panel warn fix">
      <p>{line.error || `No card called “${line.name}” was found`}</p>
      <input aria-label={`Correct line: ${line.raw}`} value={text} onChange={(e) => setText(e.target.value)} autoCorrect="off" autoCapitalize="off" spellCheck={false} />
      <div className="row">
        <button className="primary" disabled={busy} onClick={() => apply(text)}>Check again</button>
        {canSuggest && <button disabled={idea === '…'} onClick={() => void find()}>Suggest</button>}
        {!line.error && <button onClick={onText}>Use as text</button>}
        <button onClick={onRemove}>Remove</button>
      </div>
      {idea && idea !== '…' && <button className="wide" onClick={() => apply(`${line.qty || 1} ${idea}`)}>Use “{line.qty || 1} {idea}”</button>}
      {idea === '' && <p>No close match. Check the spelling, or use it as a text card.</p>}
    </div>
  );
}

function CommanderPicker({ lines, defs, chosen, onChange }: {
  lines: ParsedLine[]; defs: Map<number, CardDef>; chosen: number[]; onChange: (ids: number[]) => void;
}) {
  const [all, setAll] = useState(false);
  const openedWith = useRef(chosen);
  const likely = useMemo(() => lines.filter((l) => openedWith.current.includes(l.id) || canLead(defs.get(l.id)!)), [lines, defs]);
  const shown = all || !likely.length ? lines : likely;
  const toggle = (id: number) => onChange(chosen.includes(id) ? chosen.filter((c) => c !== id) : [...chosen, id].slice(-2));
  return (
    <section>
      <h2>Commander</h2>
      <p className="hint">Pick one, or two for partners and backgrounds.</p>
      <div className="choices">
        {shown.map((l) => (
          <button key={l.id} aria-pressed={chosen.includes(l.id)} onClick={() => toggle(l.id)}>{chosen.includes(l.id) ? '✓ ' : ''}{defs.get(l.id)!.name}</button>
        ))}
      </div>
      {!all && likely.length > 0 && likely.length < lines.length && <button onClick={() => setAll(true)}>Choose from every card</button>}
    </section>
  );
}
