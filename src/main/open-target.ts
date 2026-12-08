// 터미널 출력에서 Ctrl+클릭한 URL·경로를 열기 전에 Main이 다시 검증하는 순수 함수들.
// 렌더러가 보낸 값은 믿지 않는다: 여기서 해석·판정하고, 실행될 수 있는 파일은 Main이 직접 확인창을 띄운다.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_TEXT = 4096;

/** 열면 프로그램이 실행될 수 있는 확장자. 이 파일은 사용자 확인을 받은 뒤에만 연다 */
const RISKY_EXT = new Set([
  '.exe', '.com', '.bat', '.cmd', '.msi', '.msp', '.scr', '.pif', '.lnk', '.url', '.hta', '.cpl', '.reg', '.inf', '.scf',
  '.vbs', '.vbe', '.js', '.jse', '.wsf', '.wsh', '.ps1', '.psm1', '.jar', '.gadget', '.application', '.appref-ms',
  '.sh', '.command', '.app',
]);

/** http(s) URL만 통과시킨다. 정규화된 주소를 돌려주고, 그 밖의 스킴(file, javascript, 사용자 지정 프로토콜 등)은 null */
export function parseHttpUrl(text: string): string | null {
  if (text.length > MAX_TEXT) return null;
  try {
    const u = new URL(text);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

/**
 * 터미널에서 클릭한 문자열을 절대 경로로 바꾼다. 해석할 수 없으면 null.
 * `경로:줄(:열)` 꼬리표는 떼고, 상대 경로는 탭을 연 폴더(cwd) 기준, `~`는 사용자 홈 기준이다.
 */
export function resolveTarget(text: string, cwd: string, home: string): string | null {
  const s = text.trim();
  if (!s || s.length > MAX_TEXT || s.includes('\0')) return null;
  let resolved: string;
  if (/^file:/i.test(s)) {
    try {
      resolved = fileURLToPath(s);
    } catch {
      return null;
    }
  } else {
    const bare = s.replace(/:\d+(?::\d+)?$/, '');
    resolved = path.resolve(cwd, bare === '~' || /^~[\\/]/.test(bare) ? path.join(home, bare.slice(1)) : bare);
  }
  // Windows의 대체 데이터 스트림(a.txt:evil.exe)이나 \\?\ 접두 경로는 확장자 검사를 우회할 수 있어 받지 않는다
  if (path.sep === '\\' && resolved.indexOf(':', 2) >= 0) return null;
  return resolved;
}

/**
 * 열기 전에 사용자 확인이 필요한지. 실행될 수 있는 확장자, 폴더 모양의 앱(.app), 그리고 POSIX에서는 실행 권한이 있는 파일이다.
 * Windows는 끝의 점·공백을 무시하고 파일을 찾으므로(`a.exe.` = `a.exe`) 그것을 떼고 확장자를 본다.
 */
export function needsConfirm(target: string, stat: { isDirectory(): boolean; mode: number }, platform: NodeJS.Platform): boolean {
  const ext = path.extname(target.replace(/[. ]+$/, '')).toLowerCase();
  if (stat.isDirectory()) return ext === '.app';
  return RISKY_EXT.has(ext) || (platform !== 'win32' && (stat.mode & 0o111) !== 0);
}
