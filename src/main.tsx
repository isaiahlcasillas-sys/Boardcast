import { createRoot } from 'react-dom/client';
import { Board } from './board/Board.tsx';
import { chooseView } from './device.ts';
import { Phone } from './phone/Phone.tsx';
import './styles.css';

const isBoard = chooseView() === 'board';
document.documentElement.dataset.view = isBoard ? 'board' : 'phone';
createRoot(document.getElementById('root')!).render(isBoard ? <Board /> : <Phone />);
