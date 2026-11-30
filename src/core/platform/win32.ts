import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import type { ShellOption } from '../../shared/protocol';
import type { Platform, ShellKind } from './types';
import { searchPath } from './common';

const exists = (p: string) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

/** Windows 경로 정규화: 구분자 통일, 끝 구분자 제거(드라이브 루트 제외), 대소문자 무시, 유니코드 NFC */
export function normalizeWinPath(p: string): string {
  let s = path.win32.normalize(p.replace(/\//g, '\\')).normalize('NFC');
  if (s.length > 3) s = s.replace(/\\+$/, '');
  return s.toLowerCase();
}

export const win32Platform: Platform = {
  id: 'win32',

  listShells(): ShellOption[] {
    const env = process.env;
    const sysRoot = env.SystemRoot ?? 'C:\\Windows';
    const shells: ShellOption[] = [];
    const ps = path.join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    shells.push({ id: 'powershell', name: 'PowerShell', path: exists(ps) ? ps : 'powershell.exe' });
    const pwsh = searchPath('pwsh', env, true);
    if (pwsh) shells.push({ id: 'pwsh', name: 'PowerShell 7', path: pwsh });
    shells.push({ id: 'cmd', name: 'cmd', path: env.ComSpec ?? path.join(sysRoot, 'System32', 'cmd.exe') });
    const gitBash = [
      path.join(env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'bin', 'bash.exe'),
      path.join(env.LOCALAPPDATA ?? '', 'Programs', 'Git', 'bin', 'bash.exe'),
    ].find(exists);
    if (gitBash) shells.push({ id: 'gitbash', name: 'Git Bash', path: gitBash });
    return shells;
  },

  shellArgs(shellPath) {
    const base = path.win32.basename(shellPath).toLowerCase();
    if (base === 'powershell.exe' || base === 'pwsh.exe') return ['-NoLogo'];
    if (base === 'bash.exe') return ['--login', '-i'];
    return [];
  },

  shellKind(shellPath): ShellKind {
    const base = path.win32.basename(shellPath).toLowerCase();
    if (base === 'powershell.exe' || base === 'pwsh.exe') return 'powershell';
    if (base === 'cmd.exe') return 'cmd';
    return 'posix';
  },

  // Windows는 탐색기에서 실행해도 사용자 환경변수를 그대로 물려받는다(스파이크에서 claude를 바로 찾음).
  async loginEnv() {
    return { ...process.env };
  },

  findExecutable(name, env) {
    return searchPath(name, env, true);
  },

  parentPids() {
    // Win32_Process 전체를 한 번에 읽는다(새 에이전트 프로세스가 나타날 때만 호출되므로 1초 남짓의 비용은 허용).
    const script = 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId)" }';
    return new Promise((resolve) => {
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
        const map = new Map<number, number>();
        if (!err) {
          for (const line of stdout.split(/\r?\n/)) {
            const [pid, ppid] = line.trim().split(' ').map(Number);
            if (pid && !Number.isNaN(ppid)) map.set(pid, ppid);
          }
        }
        resolve(map);
      });
    });
  },

  normalizePath: normalizeWinPath,
};
