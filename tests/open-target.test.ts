import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { needsConfirm, parseHttpUrl, resolveTarget } from '../src/main/open-target';

const win = path.sep === '\\';
const file = { isDirectory: () => false, mode: 0o644 };
const dir = { isDirectory: () => true, mode: 0o755 };

describe('parseHttpUrl', () => {
  it('http(s)만 통과한다', () => {
    expect(parseHttpUrl('https://example.com/a b')).toBe('https://example.com/a%20b');
    expect(parseHttpUrl('http://localhost:3000/')).toBe('http://localhost:3000/');
  });
  it('그 밖의 스킴과 깨진 주소는 거부한다', () => {
    for (const s of ['file:///C:/a.exe', 'javascript:alert(1)', 'ms-msdt:/id', 'ftp://a.io', 'not a url', '']) {
      expect(parseHttpUrl(s)).toBeNull();
    }
    expect(parseHttpUrl('https://a.io/' + 'x'.repeat(5000))).toBeNull();
  });
});

describe('resolveTarget', () => {
  const cwd = path.resolve('work', 'proj');
  const home = path.resolve('home', 'me');

  it('줄·열 번호를 떼고 상대 경로는 cwd 기준으로 푼다', () => {
    expect(resolveTarget('src/a.ts:42:5', cwd, home)).toBe(path.join(cwd, 'src', 'a.ts'));
    expect(resolveTarget('../x.md', cwd, home)).toBe(path.resolve(cwd, '..', 'x.md'));
  });
  it('~는 홈 기준이다', () => {
    expect(resolveTarget('~/a.txt', cwd, home)).toBe(path.join(home, 'a.txt'));
  });
  it('빈 값·널 문자·너무 긴 값은 거부한다', () => {
    expect(resolveTarget('  ', cwd, home)).toBeNull();
    expect(resolveTarget('a\0.txt', cwd, home)).toBeNull();
    expect(resolveTarget('a'.repeat(5000), cwd, home)).toBeNull();
  });
  it.runIf(win)('file:// 주소를 경로로 바꾼다', () => {
    expect(resolveTarget('file:///C:/x/a%20b.txt', cwd, home)).toBe(String.raw`C:\x\a b.txt`);
  });
  it.runIf(win)('대체 데이터 스트림 경로는 거부한다', () => {
    expect(resolveTarget(String.raw`C:\a.txt:evil.exe`, cwd, home)).toBeNull();
    expect(resolveTarget(String.raw`C:\a.ts:42`, cwd, home)).toBe(String.raw`C:\a.ts`);
  });
});

describe('needsConfirm', () => {
  it('실행될 수 있는 확장자는 확인이 필요하다', () => {
    for (const f of ['a.exe', 'a.BAT', 'a.cmd', 'a.ps1', 'a.js', 'a.vbs', 'a.lnk', 'a.msi', 'a.jar', 'a.sh']) {
      expect(needsConfirm(f, file, 'win32')).toBe(true);
    }
  });
  it('문서·소스 파일은 확인 없이 연다', () => {
    for (const f of ['a.txt', 'a.md', 'a.ts', 'a.json', 'a.png', 'a']) {
      expect(needsConfirm(f, file, 'win32')).toBe(false);
    }
  });
  it('Windows가 무시하는 끝의 점·공백으로 확장자를 가릴 수 없다', () => {
    expect(needsConfirm('evil.exe.', file, 'win32')).toBe(true);
    expect(needsConfirm('evil.exe ', file, 'win32')).toBe(true);
  });
  it('폴더는 열어도 되고 .app 묶음만 확인한다', () => {
    expect(needsConfirm('C:\\work\\bin.exe', dir, 'win32')).toBe(false);
    expect(needsConfirm('/Applications/X.app', dir, 'darwin')).toBe(true);
  });
  it('POSIX에서는 실행 권한이 있는 파일도 확인한다', () => {
    expect(needsConfirm('/tmp/tool', { isDirectory: () => false, mode: 0o755 }, 'linux')).toBe(true);
    expect(needsConfirm('/tmp/tool', { isDirectory: () => false, mode: 0o755 }, 'win32')).toBe(false);
  });
});
