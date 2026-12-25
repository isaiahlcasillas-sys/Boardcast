import { useEffect, useState } from 'react';
import { joinSecret } from '../shared/join.ts';
import { Board } from './board/Board.tsx';
import { isTablet, savedRole, setRole, type Role } from './device.ts';
import { Phone } from './phone/Phone.tsx';

export function Root() {
  const [role, setShown] = useState(savedRole);
  const [chosen, setChosen] = useState(false);
  // Safari may open a scanned code in a tab that is still asking.
  useEffect(() => {
    if (role) return;
    const scanned = () => { if (joinSecret(location.hash)) location.reload(); };
    window.addEventListener('hashchange', scanned);
    return () => window.removeEventListener('hashchange', scanned);
  }, [role]);
  document.documentElement.dataset.view = role === 'board' ? 'board' : 'phone';
  if (role === 'board') return <Board />;
  if (role === 'hand') return <Phone justChosen={chosen} />;

  const pick = (r: Role) => { setRole(r); setChosen(true); setShown(r); };
  const hand = <button key="hand" onClick={() => pick('hand')}><b>Hand</b><span>Your private cards and controls. Best on your iPhone.</span></button>;
  const board = <button key="board" onClick={() => pick('board')}><b>Board</b><span>The battlefield everyone sees. Best on your iPad.</span></button>;
  return (
    <main className="notice choose">
      <h1>What is this device?</h1>
      {isTablet() ? [board, hand] : [hand, board]}
      <p>Next, you’ll get a code to scan with the other device.</p>
    </main>
  );
}
