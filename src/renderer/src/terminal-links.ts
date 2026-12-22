// 터미널 출력의 URL·파일 경로를 Ctrl+클릭(macOS는 Cmd+클릭)으로 여는 링크 탐지.
// 여기서는 "무엇이 링크인가"만 정한다. 실제로 열 수 있는지·실행 확인은 Main이 다시 검증한다(src/main/open-target.ts).
import type { ILinkHandler, Terminal } from '@xterm/xterm';

export type LinkKind = 'url' | 'path';

export interface FoundLink {
  kind: LinkKind;
  text: string;
  /** text 안의 위치. end는 끝 다음 칸 */
  start: number;
  end: number;
}

/** 경로 이름에 들어갈 수 없는 문자: 공백, 따옴표, 괄호, 쉼표·세미콜론, 콜론, #, 표 그리기 문자(Claude 화면의 │ 등) */
const STOP = '\\s"\'`<>|*?:()\\[\\]{},;#\\u2500-\\u259F';
/** URL에서는 괄호·쉼표·콜론·#이 쓰이므로 끝의 문장부호를 따로 떼고, 한글은 조사로 보아 끊는다 */
const URL_STOP = '\\s"\'`<>\\u2500-\\u259F\\uAC00-\\uD7A3';
const SEG = `[^${STOP}\\\\/]+`;
const BODY = `[^${STOP}]+`;
/** 폴더 없이 이름만 있는 파일은 오탐(Node.js, e.g 등)을 줄이려고 알려진 확장자만 링크로 본다 */
const NAME_EXTS = 'ts|tsx|mts|cts|js|jsx|mjs|cjs|json|md|mdx|txt|yml|yaml|xml|html|css|scss|vue|java|kt|cs|csproj|sln|py|go|rs|rb|php|swift|sql|sh|ps1|bat|cmd|log|ini|toml|properties|gradle|lock|csv|env|conf|cfg|config|png|jpg|jpeg|gif|svg|pdf|docx|xlsx|pptx|zip';

const PATH = [
  `[A-Za-z]:[\\\\/]${BODY}`, //          C:\a\b, C:/a/b
  `\\\\\\\\${BODY}`, //                  \\서버\공유
  `(?:~|\\.{1,2})[\\\\/]${BODY}`, //     ~/a, ./a, ../a
  `/${SEG}[\\\\/]${BODY}`, //            /usr/bin/x (구분자 둘 이상이어야 /clear 같은 명령을 거른다)
  `(?:${SEG}[\\\\/])+${SEG}\\.[A-Za-z0-9]{1,10}`, // src/a.ts (확장자 필수)
  `${SEG}\\.(?:${NAME_EXTS})(?![A-Za-z0-9_])`, //   README.md
].join('|');

/** 이미 이어진 토큰의 한가운데에서는 시작하지 않는다(URL 안의 경로 조각 등) */
const LOOKBEHIND = '(?<![A-Za-z0-9_\\-.~\\\\/$%@])';
const LINK_RE = new RegExp(`${LOOKBEHIND}(?:(https?://[^${URL_STOP}]+)|(?:${PATH})(?::\\d+(?::\\d+)?)?)`, 'g');
/** "terminals.ts를"처럼 확장자 뒤에 붙은 한글 조사 */
const HANGUL_TAIL = /^(.*\.[A-Za-z0-9]{1,10})[\uAC00-\uD7A3]+$/;

const count = (s: string, ch: string) => s.split(ch).length - 1;

/** 문장부호로 끝나는 부분을 뗀다. 닫는 괄호는 짝이 없을 때만 뗀다 */
function trimTail(s: string): string {
  for (;;) {
    const c = s[s.length - 1];
    const unbalanced = (open: string, close: string) => c === close && count(s, open) < count(s, close);
    if (c !== undefined && (/[.,;:!?'"]/.test(c) || unbalanced('(', ')') || unbalanced('[', ']') || unbalanced('{', '}'))) s = s.slice(0, -1);
    else return s;
  }
}

/** 한 덩어리의 글에서 URL과 경로를 찾는다 */
export function findLinks(text: string): FoundLink[] {
  const out: FoundLink[] = [];
  for (const m of text.matchAll(LINK_RE)) {
    const kind: LinkKind = m[1] === undefined ? 'path' : 'url';
    let s = trimTail(m[0]);
    if (kind === 'path') s = trimTail(s.replace(HANGUL_TAIL, '$1'));
    if (s) out.push({ kind, text: s, start: m.index, end: m.index + s.length });
  }
  return out;
}

/** OSC 8 하이퍼링크(`file://…`, `https://…`)의 주소를 링크 종류로 나눈다. 그 밖의 스킴은 null */
export function linkFromUri(uri: string): { kind: LinkKind; text: string } | null {
  if (/^https?:/i.test(uri)) return { kind: 'url', text: uri };
  if (/^file:/i.test(uri)) return { kind: 'path', text: uri };
  return null;
}

/** 이어진(wrap) 줄을 한 덩어리로 보는 최대 줄 수. 끝없이 이어진 출력 위에서 마우스를 올려도 느려지지 않게 한다 */
const MAX_ROWS = 50;

type Open = (kind: LinkKind, text: string) => void;

const hasModifier = (isMac: boolean, e: MouseEvent) => (isMac ? e.metaKey : e.ctrlKey);

/**
 * 터미널에 링크 탐지를 붙인다. 밑줄은 마우스를 올리면 항상 보이고, 열기는 Ctrl(macOS는 Cmd)을 누른 클릭에서만 한다.
 * 줄바꿈으로 이어진 긴 URL·경로도 한 링크로 잡는다.
 */
export function registerTerminalLinks(term: Terminal, isMac: boolean, open: Open): void {
  term.registerLinkProvider({
    provideLinks(y, callback) {
      const buf = term.buffer.active;
      const row = y - 1;
      let first = row;
      while (first > 0 && row - first < MAX_ROWS && buf.getLine(first)?.isWrapped) first--;

      let text = '';
      // text의 각 글자가 놓인 칸(0부터). 한글처럼 두 칸을 쓰는 글자는 w=2
      const cells: { x: number; y: number; w: number }[] = [];
      const scratch = buf.getNullCell();
      for (let r = first; r <= row + MAX_ROWS; r++) {
        const line = buf.getLine(r);
        if (!line || (r > first && !line.isWrapped)) break;
        for (let x = 0; x < line.length; x++) {
          const cell = line.getCell(x, scratch);
          if (!cell || cell.getWidth() === 0) continue;
          const chars = cell.getChars() || ' ';
          for (let i = 0; i < chars.length; i++) cells.push({ x, y: r, w: cell.getWidth() });
          text += chars;
        }
      }

      const links = findLinks(text).flatMap((l) => {
        const a = cells[l.start];
        const b = cells[l.end - 1];
        if (!a || !b || a.y > row || b.y < row) return [];
        return [{
          text: l.text,
          range: { start: { x: a.x + 1, y: a.y + 1 }, end: { x: b.x + b.w, y: b.y + 1 } },
          activate: (e: MouseEvent) => {
            if (hasModifier(isMac, e)) open(l.kind, l.text);
          },
        }];
      });
      callback(links.length ? links : undefined);
    },
  });
}

/**
 * 터미널 이름 조회(XTVERSION, `CSI > q`)에 xterm.js라고 답한다. xterm 6.0.0은 이 조회에 답하지 않는다.
 * Claude Code는 xterm.js에서는 링크 열기를 터미널에 맡기는데, 모르면 Ctrl+클릭 한 번에 양쪽이 열어 탭이 두 개가 된다.
 */
export function registerTerminalName(term: Terminal, reply: (data: string) => void): void {
  term.parser.registerCsiHandler({ prefix: '>', final: 'q' }, (params) => {
    if (params[0]) return false;
    reply('\x1bP>|xterm.js(6.0.0)\x1b\\');
    return true;
  });
}

/** OSC 8 하이퍼링크 처리.기본 처리는 확인창을 띄운 뒤 새 창을 여는데, 새 창은 막혀 있어 아무 일도 일어나지 않는다 */
export function osc8Handler(isMac: boolean, open: Open): ILinkHandler {
  return {
    allowNonHttpProtocols: true,
    activate: (e, uri) => {
      const link = linkFromUri(uri);
      if (link && hasModifier(isMac, e)) open(link.kind, link.text);
    },
  };
}
