import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConfigStore, displayNames } from '../src/core/config-store';
import { normalizeWinPath } from '../src/core/platform/win32';
import { normalizePosixPath } from '../src/core/platform/posix';
import { buildCommandLine } from '../src/core/terminal/command-line';
import { sanitizeEnv } from '../src/core/terminal/env';

describe('경로 정규화 (미결 24)', () => {
  it.each([
    ['C:\\Work\\App', 'c:\\work\\app'],
    ['c:/work/app/', 'c:\\work\\app'],
    ['C:\\work\\app\\\\', 'c:\\work\\app'],
    ['C:\\', 'c:\\'],
    ['C:\\work\\.\\app', 'c:\\work\\app'],
    ['C:\\작업\\앱', 'c:\\작업\\앱'],
  ])('Windows %s → %s', (input, out) => expect(normalizeWinPath(input)).toBe(out));

  it('macOS 한글 경로(NFD)는 NFC로 맞춘다', () => {
    expect(normalizePosixPath('/Users/me/한글/'.normalize('NFD'))).toBe('/Users/me/한글');
    expect(normalizePosixPath('/')).toBe('/');
  });
});

describe('패키지 표시명', () => {
  it('마지막 폴더명, 겹치면 상위 폴더를 붙인다', () => {
    expect(displayNames(['C:\\a\\cdp_api', 'C:\\b\\app', 'D:\\c\\App'])).toEqual(['cdp_api', 'b/app', 'c/App']);
  });
});

describe('ConfigStore', () => {
  const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ch-cfg-'));

  it('패키지 추가·중복 거부·삭제, 다시 열어도 유지', () => {
    const dir = tmp();
    const pkgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-pkg-'));
    const s = new ConfigStore(dir, normalizeWinPath);
    const r = s.addPackage(pkgDir);
    expect(r.ok).toBe(true);
    const dup = s.addPackage(pkgDir.toUpperCase() + '\\');
    expect(dup).toMatchObject({ ok: false, reason: 'duplicate' });
    expect(s.addPackage(path.join(pkgDir, 'none'))).toMatchObject({ ok: false, reason: 'notDirectory' });
    expect(new ConfigStore(dir, normalizeWinPath).listPackages()).toHaveLength(1);
    if (r.ok) s.removePackage(r.pkg.id);
    expect(new ConfigStore(dir, normalizeWinPath).listPackages()).toHaveLength(0);
    expect(fs.existsSync(pkgDir)).toBe(true); // 실제 폴더는 그대로 (F2-2)
  });

  it('손상된 설정 파일은 백업하고 기본값으로 시작한다', () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, 'config.json'), '{ broken');
    const s = new ConfigStore(dir, normalizeWinPath);
    expect(s.settings.theme).toBe('dark');
    expect(fs.readdirSync(dir).some((f) => f.startsWith('config.json.broken-'))).toBe(true);
  });

  it('설정 부분 갱신은 다른 값을 유지하고 잘못된 값은 무시한다', () => {
    const s = new ConfigStore(tmp(), normalizeWinPath);
    s.updateSettings({ agentVisible: { claude: false } });
    s.updateSettings({ theme: 'light', terminal: { shellId: 'cmd' } });
    s.updateSettings({ theme: 'neon' as never });
    expect(s.settings).toMatchObject({ theme: 'light', terminal: { shellId: 'cmd', customPath: '' }, agentVisible: { claude: false, codex: true } });
  });
});

describe('재개 명령 인용', () => {
  const id = '11111111-2222-3333-4444-555555555555';
  it('PowerShell: 이름은 그대로, 공백 경로는 호출 연산자와 작은따옴표', () => {
    expect(buildCommandLine('powershell', 'claude', ['--resume', id])).toBe(`claude --resume ${id}`);
    expect(buildCommandLine('powershell', "C:\\Program Files\\it's\\claude.exe", ['--resume', id])).toBe(`& 'C:\\Program Files\\it''s\\claude.exe' --resume ${id}`);
  });
  it('cmd: 공백 경로는 큰따옴표', () => {
    expect(buildCommandLine('cmd', 'C:\\My Tools\\claude.exe', ['-r', id])).toBe(`"C:\\My Tools\\claude.exe" -r ${id}`);
  });
  it('POSIX: 역슬래시가 든 경로는 작은따옴표로 감싼다', () => {
    expect(buildCommandLine('posix', 'C:\\bin\\claude.exe', ['--resume', id])).toBe(`'C:\\bin\\claude.exe' --resume ${id}`);
    expect(buildCommandLine('posix', '/usr/local/bin/claude', ['--resume', id])).toBe(`/usr/local/bin/claude --resume ${id}`);
  });
});

describe('PTY 환경변수 정리 (A9)', () => {
  it('이전 세션 표식은 지우고 사용자 설정은 남긴다', () => {
    const env = sanitizeEnv({
      PATH: 'x', CLAUDECODE: '1', CLAUDE_CODE_CHILD_SESSION: '1', claude_code_session_id: 'a', ORCA_TAB_ID: '3',
      CLAUDE_CONFIG_DIR: 'D:\\claude', CLAUDE_EFFORT: 'high', TERM_PROGRAM: 'orca',
    });
    expect(env).toMatchObject({ PATH: 'x', CLAUDE_CONFIG_DIR: 'D:\\claude', CLAUDE_EFFORT: 'high' });
    for (const k of ['CLAUDECODE', 'CLAUDE_CODE_CHILD_SESSION', 'claude_code_session_id', 'ORCA_TAB_ID', 'TERM_PROGRAM']) expect(env).not.toHaveProperty(k);
  });
});
