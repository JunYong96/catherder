import { describe, expect, it } from 'vitest';
import { findLinks, linkFromUri, registerTerminalLinks, registerTerminalName } from '../src/renderer/src/terminal-links';

const texts = (s: string) => findLinks(s).map((l) => `${l.kind}:${l.text}`);

describe('findLinks: URL', () => {
  it('끝의 문장부호는 링크에서 뺀다', () => {
    expect(texts('see https://example.com/a?b=1#c, ok')).toEqual(['url:https://example.com/a?b=1#c']);
    expect(texts('(https://example.com/x)')).toEqual(['url:https://example.com/x']);
  });
  it('짝이 맞는 괄호는 URL의 일부로 둔다', () => {
    expect(texts('https://en.wikipedia.org/wiki/A_(b)')).toEqual(['url:https://en.wikipedia.org/wiki/A_(b)']);
  });
  it('URL 뒤에 붙은 한글 조사는 뺀다', () => {
    expect(texts('https://example.com/x를 열면')).toEqual(['url:https://example.com/x']);
  });
  it('URL 안쪽을 경로로 다시 잡지 않는다', () => {
    expect(texts('https://example.com/x/y.html')).toEqual(['url:https://example.com/x/y.html']);
  });
});

describe('findLinks: 경로', () => {
  it('절대 경로와 줄·열 번호', () => {
    expect(texts(String.raw`C:\Users\GIT\a.ts:42:5 에서`)).toEqual([String.raw`path:C:\Users\GIT\a.ts:42:5`]);
    expect(texts('C:/work/a.ts')).toEqual(['path:C:/work/a.ts']);
  });
  it('상대 경로', () => {
    expect(texts('src/main/index.ts:84')).toEqual(['path:src/main/index.ts:84']);
    expect(texts('./a/b')).toEqual(['path:./a/b']);
    expect(texts('../x/y.ts')).toEqual(['path:../x/y.ts']);
    expect(texts('~/work/a.md')).toEqual(['path:~/work/a.md']);
  });
  it('POSIX 절대 경로는 구분자가 둘 이상일 때만', () => {
    expect(texts('/usr/bin/node')).toEqual(['path:/usr/bin/node']);
    expect(texts('/clear 1/2 and/or')).toEqual([]);
  });
  it('폴더 없이 이름만 있으면 알려진 확장자만', () => {
    expect(texts('terminals.ts를 수정')).toEqual(['path:terminals.ts']);
    expect(texts('README.md 참고')).toEqual(['path:README.md']);
    expect(texts('e.g. v1.3.0 i.e.')).toEqual([]);
  });
  it('확장자가 더 긴 이름을 잘라 잡지 않는다', () => {
    expect(texts('a.tsx')).toEqual(['path:a.tsx']);
  });
  it('한글 파일 이름과 뒤에 붙은 조사', () => {
    expect(texts('docs/최종.docx를 열어')).toEqual(['path:docs/최종.docx']);
    expect(texts(String.raw`C:\문서\보고서.docx를`)).toEqual([String.raw`path:C:\문서\보고서.docx`]);
  });
  it('끝의 문장부호·괄호·표 그리기 문자는 뺀다', () => {
    expect(texts('see src/a.ts.')).toEqual(['path:src/a.ts']);
    expect(texts('(src/a.ts)')).toEqual(['path:src/a.ts']);
    expect(texts('│ src/a.ts │')).toEqual(['path:src/a.ts']);
    expect(texts('`src/a.ts`')).toEqual(['path:src/a.ts']);
  });
  it('한 줄에 여럿이면 위치를 함께 돌려준다', () => {
    const s = 'a src/a.ts and https://x.io/p z';
    const [p, u] = findLinks(s);
    expect(s.slice(p.start, p.end)).toBe('src/a.ts');
    expect(s.slice(u.start, u.end)).toBe('https://x.io/p');
  });
});

/** 글자 하나를 터미널 칸으로 펼친다. 한글은 두 칸(뒤 칸은 너비 0), 모자라는 칸은 빈 칸으로 채운다 */
function fakeTerm(rows: { text: string; wrapped?: boolean }[], cols: number) {
  const lines = rows.map((r) => {
    const cells: { chars: string; width: number }[] = [];
    for (const ch of r.text) {
      const wide = ch >= '가' && ch <= '힣';
      cells.push({ chars: ch, width: wide ? 2 : 1 });
      if (wide) cells.push({ chars: '', width: 0 });
    }
    while (cells.length < cols) cells.push({ chars: '', width: 1 });
    return {
      isWrapped: !!r.wrapped,
      length: cols,
      getCell: (x: number) => ({ getChars: () => cells[x].chars, getWidth: () => cells[x].width }),
    };
  });
  let provider: { provideLinks(y: number, cb: (l: any[] | undefined) => void): void } | undefined;
  const term = {
    buffer: { active: { getLine: (i: number) => lines[i], getNullCell: () => ({}) } },
    registerLinkProvider: (p: typeof provider) => void (provider = p),
  };
  const opened: string[] = [];
  registerTerminalLinks(term as never, false, (kind, text) => void opened.push(`${kind}:${text}`));
  const linksAt = (y: number) => {
    let out: any[] | undefined;
    provider!.provideLinks(y, (l) => void (out = l));
    return out;
  };
  return { linksAt, opened };
}

describe('registerTerminalLinks', () => {
  it('줄바꿈으로 이어진 URL은 어느 줄에서든 한 링크로 잡는다', () => {
    const { linksAt } = fakeTerm([{ text: 'go https://a' }, { text: '.io/path ok', wrapped: true }], 12);
    const expected = { start: { x: 4, y: 1 }, end: { x: 8, y: 2 } };
    expect(linksAt(1)![0].range).toEqual(expected);
    expect(linksAt(2)![0].range).toEqual(expected);
    expect(linksAt(1)![0].text).toBe('https://a.io/path');
  });

  it('한글 두 칸 글자의 끝 칸까지 범위에 넣는다', () => {
    const { linksAt } = fakeTerm([{ text: 'docs/최종.docx 끝' }], 30);
    const [link] = linksAt(1)!;
    expect(link.text).toBe('docs/최종.docx');
    // d,o,c,s,/ = 5칸, 최·종 = 4칸, .docx = 5칸 → 1~14칸
    expect(link.range).toEqual({ start: { x: 1, y: 1 }, end: { x: 14, y: 1 } });
  });

  it('링크가 없는 줄은 undefined, 이어진 줄이 아니면 앞 줄과 합치지 않는다', () => {
    const { linksAt } = fakeTerm([{ text: 'src/a' }, { text: '.ts' }], 12);
    expect(linksAt(1)).toBeUndefined();
    expect(linksAt(2)).toBeUndefined();
  });

  it('Ctrl 없이 클릭하면 열지 않는다', () => {
    const { linksAt, opened } = fakeTerm([{ text: 'src/a.ts' }], 20);
    const [link] = linksAt(1)!;
    link.activate({ ctrlKey: false, metaKey: false });
    expect(opened).toEqual([]);
    link.activate({ ctrlKey: true, metaKey: false });
    expect(opened).toEqual(['path:src/a.ts']);
  });
});

describe('registerTerminalName', () => {
  it('터미널 이름 조회에만 xterm.js라고 답한다', () => {
    let handler: ((params: number[]) => boolean) | undefined;
    const sent: string[] = [];
    const term = { parser: { registerCsiHandler: (_id: unknown, h: typeof handler) => void (handler = h) } };
    registerTerminalName(term as never, (d) => void sent.push(d));
    expect(handler!([1])).toBe(false);
    expect(sent).toEqual([]);
    expect(handler!([0])).toBe(true);
    expect(sent).toEqual(['\x1bP>|xterm.js(6.0.0)\x1b\\']);
  });
});

describe('linkFromUri', () => {
  it('http(s)와 file만 받는다', () => {
    expect(linkFromUri('https://a.io')).toEqual({ kind: 'url', text: 'https://a.io' });
    expect(linkFromUri('file:///C:/a.txt')).toEqual({ kind: 'path', text: 'file:///C:/a.txt' });
    expect(linkFromUri('javascript:alert(1)')).toBeNull();
    expect(linkFromUri('ms-msdt:/id')).toBeNull();
  });
});
