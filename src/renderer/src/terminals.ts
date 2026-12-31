import { Terminal, type ITheme } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebglAddon } from '@xterm/addon-webgl';
import '@xterm/xterm/css/xterm.css';
// 터미널 폰트 동봉: Cascadia Mono(SIL OFL 1.1). 라틴과 블록·선 문자(U+2500~259F, claude 로고) 묶음만 넣는다
import '@fontsource/cascadia-mono/latin-400.css';
import '@fontsource/cascadia-mono/latin-700.css';
import '@fontsource/cascadia-mono/symbols2-400.css';
import '@fontsource/cascadia-mono/symbols2-700.css';
import type { Theme } from '../../shared/protocol';
import { core } from './rpc';
import { osc8Handler, registerTerminalLinks, registerTerminalName, type LinkKind } from './terminal-links';

const isMac = window.catherder.platform === 'darwin';

const THEMES: Record<Theme, ITheme> = {
  dark: {
    background: '#1a1b1e', foreground: '#dfe1e5', cursor: '#f2b84b', cursorAccent: '#1a1b1e',
    selectionBackground: 'rgba(242, 184, 75, 0.35)',
  },
  light: {
    background: '#fffaf2', foreground: '#2a2418', cursor: '#d9971a', cursorAccent: '#fffaf2',
    selectionBackground: 'rgba(217, 151, 26, 0.3)',
    // 밝은 배경에서 읽히지 않는 기본 노랑·흰색을 어둡게 바꾼다
    yellow: '#9a6a00', brightYellow: '#b07d00', white: '#6b6255', brightWhite: '#3a3326',
  },
};

/**
 * 터미널 폰트. 동봉한 Cascadia Mono를 먼저 쓰고, 없는 기호(✳ ❯ ⏵ 등)는 Segoe UI Symbol, 한글은 맑은 고딕으로 넘어간다.
 * 앱 기본 폰트(Consolas·맑은 고딕)에는 claude 로고 문자가 없어 깨져 보였다(2026-11-30 확인).
 */
export const TERMINAL_FONT = '"Cascadia Mono", Consolas, "Segoe UI Symbol", "D2Coding", "Malgun Gothic", Menlo, monospace';

/** xterm이 글자 폭을 재기 전에 동봉 폰트를 읽어 둔다. 늦게 읽히면 칸 폭이 어긋난다 */
export function loadTerminalFont(): Promise<unknown> {
  return Promise.all([document.fonts.load('13px "Cascadia Mono"'), document.fonts.load('13px "Cascadia Mono"', '█')]).catch(() => undefined);
}

interface Entry {
  term: Terminal;
  fit: FitAddon;
  el: HTMLDivElement;
  webgl?: WebglAddon;
}

const entries = new Map<number, Entry>();
/** 탭이 만들어지기 전에 도착한 출력. 재개 직후 셸 출력이 탭보다 먼저 올 수 있다 */
const early = new Map<number, string[]>();
let theme: Theme = 'dark';
/** WebGL을 만들 수 없는 환경(가상 머신, 원격 데스크톱, 오래된 드라이버)이면 이후로는 시도하지 않고 DOM 렌더러를 쓴다 */
let webglUnavailable = false;
/** 컨텍스트 유실 횟수. 반복해서 끊기는 환경(절전 복귀, 원격 데스크톱 등)이면 이번 실행 동안 WebGL을 끈다 */
let webglLosses = 0;
const MAX_WEBGL_LOSSES = 3;

core.on('terminal.data', ({ id, data }) => {
  const e = entries.get(id);
  if (!e) {
    const buf = early.get(id) ?? [];
    buf.push(data);
    early.set(id, buf);
    return;
  }
  write(id, e, data);
});

function write(id: number, e: Entry, data: string): void {
  // 화면에 다 쓴 뒤 알려야 Core가 출력을 조절할 수 있다(백프레셔)
  e.term.write(data, () => core.notify('terminal.ack', { id, chars: data.length }));
}

/**
 * 복사·붙여넣기 (01-requirements F1, 스파이크 7장).
 * Windows: 선택이 있을 때만 Ctrl+C=복사(복사 후 선택 해제), 없으면 중단 신호. Ctrl+Shift+C는 항상 복사.
 * Ctrl+V는 브라우저 기본 paste 이벤트에 맡긴다(직접 붙여넣으면 두 번 입력됨). macOS는 Cmd+C/V.
 */
function attachClipboard(term: Terminal, el: HTMLElement): void {
  const copySelection = () => {
    const s = term.getSelection();
    if (!s) return false;
    void navigator.clipboard.writeText(s);
    term.clearSelection();
    return true;
  };
  term.attachCustomKeyEventHandler((e) => {
    if (e.type !== 'keydown' || e.altKey) return true;
    const mod = isMac ? e.metaKey : e.ctrlKey;
    if (e.code === 'KeyC' && (isMac ? e.metaKey : e.ctrlKey && (e.shiftKey || term.hasSelection()))) {
      copySelection();
      return false;
    }
    if (e.code === 'KeyV' && mod) return false;
    // xterm은 Shift+Enter도 Enter와 같은 \r로 보내 줄바꿈이 안 된다. Alt+Enter와 같은 ESC+CR로 바꿔 보낸다.
    // preventDefault로 뒤따르는 keypress(\r 중복 전송)를 막는다
    if (e.key === 'Enter' && e.shiftKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      term.input('\x1b\r');
      return false;
    }
    // 앱 단축키는 셸로 보내지 않고 창에서 처리한다
    if (isAppShortcut(e)) return false;
    return true;
  });
  // 우클릭: 선택이 있으면 복사, 없으면 붙여넣기 (Windows Terminal 방식)
  el.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (!copySelection()) {
      void navigator.clipboard.readText().then((t) => t && term.paste(t));
    }
  });
}

/** 앱 단축키 (미결 22): 새 탭, 탭 닫기, 탭 전환, 좌우·상하 분할, 설정 */
export function isAppShortcut(e: KeyboardEvent): boolean {
  if (e.altKey) return false;
  // 탭 전환은 macOS에서도 Ctrl+Tab이다(Cmd+Tab은 OS의 앱 전환이 가져간다)
  if (e.code === 'Tab') return e.ctrlKey;
  const mod = isMac ? e.metaKey : e.ctrlKey;
  if (!mod) return false;
  if (e.shiftKey && ['KeyT', 'KeyW', 'KeyE', 'KeyO'].includes(e.code)) return true;
  return e.code === 'Comma';
}

/** onLink: 출력의 URL·경로를 Ctrl(macOS는 Cmd)+클릭했을 때 부른다 */
export function createTerminal(id: number, onLink: (kind: LinkKind, text: string) => void): HTMLDivElement {
  const existing = entries.get(id);
  if (existing) return existing.el;
  const el = document.createElement('div');
  el.className = 'xterm-host';
  const term = new Terminal({
    fontFamily: TERMINAL_FONT,
    fontSize: 13,
    lineHeight: 1.2,
    scrollback: 10000,
    cursorBlink: true,
    allowProposedApi: true,
    // macOS: 프로그램이 마우스를 쓰는 화면(claude)에서는 Option+드래그로 글자를 선택한다(다른 OS는 Shift+드래그)
    macOptionClickForcesSelection: true,
    theme: THEMES[theme],
    linkHandler: osc8Handler(isMac, onLink),
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  registerTerminalLinks(term, isMac, onLink);
  registerTerminalName(term, (data) => term.input(data, false));
  const entry = { term, fit, el };
  entries.set(id, entry);
  term.onData((data) => core.notify('terminal.write', { id, data }));
  term.onResize(({ cols, rows }) => core.notify('terminal.resize', { id, cols, rows }));
  attachClipboard(term, el);
  // WebGL 애드온은 컨텍스트가 끊기면 복구를 3초 기다린 뒤에야 알리고, 그동안 화면이 하얗게 비어 보인다.
  // 캔버스의 유실 이벤트를 바로 받아 DOM 렌더러로 전환한다(다음에 탭이 보일 때 다시 붙인다)
  el.addEventListener('webglcontextlost', () => {
    if (++webglLosses >= MAX_WEBGL_LOSSES) webglUnavailable = true;
    detachWebgl(id);
  }, true);
  return el;
}

/** 컨테이너가 DOM에 붙은 뒤 한 번 연다 */
export function openTerminal(id: number): void {
  const e = entries.get(id);
  if (!e || e.term.element) return;
  e.term.open(e.el);
  fitTerminal(id);
  const buf = early.get(id);
  early.delete(id);
  buf?.forEach((d) => write(id, e, d));
}

export function fitTerminal(id: number): void {
  const e = entries.get(id);
  if (!e?.term.element || !e.el.offsetParent) return; // 숨겨진 탭은 크기를 잴 수 없다
  try {
    e.fit.fit();
  } catch {
    // 크기가 0인 순간
  }
}

/**
 * 보이는 탭에만 WebGL 렌더러를 붙인다. WebGL은 블록·선 문자를 폰트 없이 칸에 맞춰 직접 그린다(customGlyphs).
 * 숨긴 탭은 해제해 WebGL 컨텍스트를 보이는 수(최대 2개)만 쓴다(Chromium은 페이지당 컨텍스트 수가 제한돼 넘으면 오래된 것이 끊긴다).
 * 만들지 못하거나 컨텍스트가 끊기면 DOM 렌더러로 돌아간다. 터미널 내용은 유지된다.
 */
export function attachWebgl(id: number): void {
  const e = entries.get(id);
  if (!e?.term.element || e.webgl || webglUnavailable) return;
  try {
    const addon = new WebglAddon();
    addon.onContextLoss(() => detachWebgl(id));
    e.term.loadAddon(addon);
    e.webgl = addon;
  } catch {
    webglUnavailable = true;
  }
}

export function detachWebgl(id: number): void {
  const e = entries.get(id);
  if (!e?.webgl) return;
  const addon = e.webgl;
  e.webgl = undefined;
  try {
    addon.dispose();
  } catch {
    // 컨텍스트가 이미 끊긴 경우
  }
}

export function focusTerminal(id: number): void {
  entries.get(id)?.term.focus();
}

export function disposeTerminal(id: number): void {
  entries.get(id)?.term.dispose();
  entries.delete(id);
  early.delete(id);
}

export function disposeAllTerminals(): void {
  [...entries.keys()].forEach(disposeTerminal);
}

/** 새 탭을 만들 때 Core에 알려 줄 초기 크기(preferred 터미널 우선, 없으면 보이는 아무 터미널) */
export function currentSize(preferred?: number): { cols: number; rows: number } {
  const first = preferred === undefined ? undefined : entries.get(preferred);
  for (const e of first ? [first, ...entries.values()] : entries.values()) if (e.el.offsetParent) return { cols: e.term.cols, rows: e.term.rows };
  return { cols: 100, rows: 30 };
}

export function setTerminalTheme(t: Theme): void {
  theme = t;
  entries.forEach((e) => (e.term.options.theme = THEMES[t]));
}
