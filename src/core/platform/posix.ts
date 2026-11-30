// macOS(및 Linux) 구현. ※ 미검증: Windows 1차 개발 범위라 실제 macOS에서 확인하지 않았다.
// mac 개발 시 확인할 것: Finder 실행 시 로그인 셸 환경 읽기, node-pty 동작, 한글(NFD) 경로, Claude 폴더명 인코딩.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import type { ShellOption } from '../../shared/protocol';
import type { Platform, ShellKind } from './types';
import { searchPath } from './common';

export function normalizePosixPath(p: string): string {
  let s = path.posix.normalize(p).normalize('NFC');
  if (s.length > 1) s = s.replace(/\/+$/, '');
  return s;
}

let envCache: Promise<NodeJS.ProcessEnv> | undefined;

export const posixPlatform: Platform = {
  id: process.platform,

  listShells(): ShellOption[] {
    const shells: ShellOption[] = [];
    const login = process.env.SHELL;
    const candidates = [login, '/bin/zsh', '/bin/bash', '/opt/homebrew/bin/fish'].filter((p): p is string => !!p);
    for (const p of [...new Set(candidates)]) {
      if (fs.existsSync(p)) shells.push({ id: path.basename(p), name: path.basename(p), path: p });
    }
    return shells;
  },

  shellArgs() {
    return ['-l'];
  },

  shellKind(): ShellKind {
    return 'posix';
  },

  // Finder로 실행한 앱은 사용자 셸의 PATH를 물려받지 못하므로 로그인 셸을 한 번 실행해 환경변수를 읽는다.
  loginEnv() {
    envCache ??= new Promise((resolve) => {
      const shell = process.env.SHELL ?? '/bin/zsh';
      execFile(shell, ['-ilc', 'env -0'], { timeout: 5000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
        if (err) return resolve({ ...process.env });
        const env: NodeJS.ProcessEnv = {};
        for (const pair of stdout.split('\0')) {
          const i = pair.indexOf('=');
          if (i > 0) env[pair.slice(0, i)] = pair.slice(i + 1);
        }
        resolve({ ...process.env, ...env });
      });
    });
    return envCache;
  },

  findExecutable(name, env) {
    return searchPath(name, env, false);
  },

  parentPids() {
    return new Promise((resolve) => {
      execFile('ps', ['-A', '-o', 'pid=,ppid='], (err, stdout) => {
        const map = new Map<number, number>();
        if (!err) {
          for (const line of stdout.split('\n')) {
            const [pid, ppid] = line.trim().split(/\s+/).map(Number);
            if (pid) map.set(pid, ppid);
          }
        }
        resolve(map);
      });
    });
  },

  normalizePath: normalizePosixPath,
};
