import { createRoot } from 'react-dom/client';
import { Board } from './board/Board.tsx';
import { Phone } from './phone/Phone.tsx';
import './styles.css';

const isBoard = location.pathname.replace(/\/$/, '') === '/board';
document.documentElement.dataset.view = isBoard ? 'board' : 'phone';
createRoot(document.getElementById('root')!).render(isBoard ? <Board /> : <Phone />);
