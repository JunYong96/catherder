import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { UUID_RE } from '../../../shared/protocol';
import type { Platform } from '../../platform';
import type { AgentAdapter, LiveSession, LiveStatus, SessionFileRef } from '../types';
import { defaultClaudeHome, type ClaudeHome } from './home';
import { perf } from '../../perf';
import { parseClaudeSessionIncremental, type ClaudeParseState } from './parser';

/** 이어서 파싱할 상태를 둘 최대 파일 수. 작업 중인 세션 몇 개면 충분하다 */
const PARSE_STATE_MAX = 32;

export function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'; // 권한이 없을 뿐 살아 있음
  }
}

/**
 * status 값: busy(작업 중), idle(대기), waiting(입력/선택 필요. waitingFor에 이유가 있다. Claude Code 2.1.33x 실행 파일에서 확인).
 * 모르는 값은 대기로 본다.
 */
export function toLiveStatus(v: unknown): 'busy' | 'idle' | 'waiting' {
  return v === 'busy' ? 'busy' : v === 'waiting' ? 'waiting' : 'idle';
}

/**
 * Claude Code 어댑터 (검증 근거: planning/02-tech-verification.md 2장).
 * - 세션: <claude 폴더>/projects/<인코딩된 폴더명>/<세션ID>.jsonl. 하위 폴더(서브에이전트 기록)는 제외
 * - 실행 중 세션: <claude 폴더>/sessions/<PID>.json (비공개 내부 형식. 못 읽으면 상태 알 수 없음)
 * - 같은 폴더의 .key 파일은 비밀값일 수 있어 절대 읽지 않는다.
 */
export function createClaudeAdapter(platform: Platform, home = os.homedir(), ch: ClaudeHome = defaultClaudeHome(home)): AgentAdapter {
  const root = ch.root;
  const projectsDir = path.join(root, 'projects');
  const sessionsDir = path.join(root, 'sessions');
  /** 파일별 이어서 파싱할 상태. 최근에 파싱한 파일만 둔다(Map은 넣은 순서를 지키므로 가장 오래된 것부터 버린다) */
  const parseStates = new Map<string, ClaudeParseState>();

  return {
    id: 'claude',
    cliName: 'claude',

    detect(env) {
      const onPathHit = platform.findExecutable('claude', env);
      if (onPathHit) return { installed: true, cliPath: onPathHit, onPath: true };
      const exe = platform.id === 'win32' ? 'claude.exe' : 'claude';
      const known = [path.join(home, '.local', 'bin', exe), path.join(root, 'local', exe)];
      const hit = known.find((p) => fs.existsSync(p));
      return hit ? { installed: true, cliPath: hit, onPath: false } : { installed: false, onPath: false };
    },

    async listSessionFiles() {
      const refs: SessionFileRef[] = [];
      let dirs: fs.Dirent[];
      try {
        dirs = await fs.promises.readdir(projectsDir, { withFileTypes: true });
      } catch {
        return refs; // 아직 Claude를 한 번도 실행하지 않은 PC
      }
      for (const d of dirs) {
        if (!d.isDirectory()) continue;
        const dp = path.join(projectsDir, d.name);
        let files: fs.Dirent[];
        try {
          files = await fs.promises.readdir(dp, { withFileTypes: true });
        } catch {
          continue;
        }
        for (const f of files) {
          if (!f.isFile() || !f.name.endsWith('.jsonl') || !UUID_RE.test(f.name.slice(0, -6))) continue;
          const file = path.join(dp, f.name);
          try {
            const st = await fs.promises.stat(file);
            refs.push({ file, mtimeMs: Math.floor(st.mtimeMs), size: st.size });
          } catch {
            // 나열과 stat 사이에 지워진 파일
          }
        }
      }
      return refs;
    },

    async parseSession(ref) {
      // 읽다가 실패하면 상태가 반쯤 갱신될 수 있으므로 먼저 빼 두고, 성공했을 때만 다시 넣는다(최근 사용순)
      const prev = parseStates.get(ref.file);
      parseStates.delete(ref.file);
      const r = await parseClaudeSessionIncremental(ref.file, path.basename(ref.file, '.jsonl'), ref.mtimeMs, prev);
      perf.count('parse.bytes', r.bytesRead);
      parseStates.set(ref.file, r.state);
      if (parseStates.size > PARSE_STATE_MAX) parseStates.delete(parseStates.keys().next().value!);
      return r.session;
    },

    watchRoots() {
      return [projectsDir];
    },

    async liveStatus(): Promise<LiveStatus> {
      let names: string[];
      try {
        names = await fs.promises.readdir(sessionsDir);
      } catch {
        return { available: false, sessions: [] };
      }
      const jsonNames = names.filter((n) => /^\d+\.json$/.test(n));
      const sessions: LiveSession[] = [];
      let parsed = 0;
      for (const n of jsonNames) {
        try {
          const o = JSON.parse(await fs.promises.readFile(path.join(sessionsDir, n), 'utf8'));
          if (typeof o.pid !== 'number' || typeof o.sessionId !== 'string') continue;
          parsed++;
          if (!isPidAlive(o.pid)) continue; // 종료된 프로세스의 낡은 기록
          sessions.push({ sessionId: o.sessionId, pid: o.pid, status: toLiveStatus(o.status), cwd: String(o.cwd ?? '') });
        } catch {
          // 쓰는 도중이거나 형식이 바뀐 파일
        }
      }
      // 기록 파일이 있는데 하나도 해석하지 못했다면 형식이 바뀐 것으로 본다
      return { available: jsonNames.length === 0 || parsed > 0, sessions };
    },

    resumeArgs(sessionId) {
      return ['--resume', sessionId];
    },
  };
}
