import { createRoot } from 'react-dom/client';
import { App } from './App';
import { connect, wireEvents } from './actions';
import { loadTerminalFont } from './terminals';
import './styles.css';

document.documentElement.dataset.os = window.catherder.platform === 'darwin' ? 'mac' : 'win';
wireEvents();
// Main이 Core 포트를 넘겨 준다(Core가 재시작되면 새 포트가 다시 온다). React 마운트보다 먼저 올 수 있어 여기서 받는다
window.addEventListener('message', (e) => {
  if (e.source === window && e.data?.type === 'catherder:core-port' && e.ports[0]) void connect(e.ports[0]);
});

// 터미널 칸 폭이 동봉 폰트 기준으로 재지도록 폰트를 먼저 읽고 그린다(실패해도 그린다)
void loadTerminalFont().finally(() => createRoot(document.getElementById('root')!).render(<App />));
