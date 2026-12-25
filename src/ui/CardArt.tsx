import { useState } from 'react';
import type { PublicFace } from '../../shared/snapshot.ts';

/** Turns "{2}{W}" and symbols inside rules text into readable pips. */
export function Symbols({ text }: { text: string }) {
  return <>{text.split(/(\{[^}]+\})/).map((part, i) => {
    const m = /^\{([^}]+)\}$/.exec(part);
    return m ? <span key={i} className={`pip pip-${m[1][0]}`}>{m[1]}</span> : part;
  })}</>;
}

/** The text version is always underneath, so a missing or slow image still leaves a usable card. */
export function CardArt({ face, flipped = false, large = false }: { face: PublicFace; flipped?: boolean; large?: boolean }) {
  const [failed, setFailed] = useState('');
  // The normal size is usually cached already; the large one then loads on top of it.
  const sources = [face.image, large ? face.image.replace('/normal/', '/large/') : ''].filter((s) => s && s !== failed);
  return (
    <div className="art">
      <div className="art-text">
        <b>{face.name}</b>
        {face.manaCost && <span><Symbols text={face.manaCost} /></span>}
        <i>{face.typeLine || 'Text card'}</i>
        <p><Symbols text={face.text} /></p>
        {face.pt && <strong>{face.pt}</strong>}
      </div>
      {sources.map((src) => (
        <img key={src} src={src} alt="" className={flipped ? 'upside-down' : ''} draggable={false} referrerPolicy="no-referrer" onError={() => setFailed(src)} />
      ))}
    </div>
  );
}

export const CardBack = ({ label }: { label: string }) => <div className="art art-back"><b>{label}</b></div>;

export function RulesText({ face }: { face: PublicFace }) {
  return (
    <div className="rules">
      <h3>{face.name} <span className="cost"><Symbols text={face.manaCost} /></span></h3>
      <p className="type">{face.typeLine}{face.pt && <strong> {face.pt}</strong>}</p>
      {face.text.split('\n').map((line, i) => <p key={i}><Symbols text={line} /></p>)}
    </div>
  );
}
