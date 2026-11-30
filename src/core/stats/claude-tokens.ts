import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { UUID_RE, type ProviderTokens, type TokenTotals } from '../../shared/protocol';

/**
 * Claude 로컬 기록의 토큰 집계 (F5-5, 미결 18. 근거: 02-tech-verification 7.2)
 * - 직접 대화: projects/<폴더>/<세션ID>.jsonl
 * - 하위 에이전트: projects/<폴더>/<세션ID>/subagents/*.jsonl (합계에 포함하고 몫을 따로 센다, 사용자 결정)
 * - 같은 message.id가 여러 줄·여러 파일(재개·분기)에 나오므로 모든 파일을 통틀어 한 번만 센다.
 * - 이 PC의 Claude Code 기록만 담는다(데스크톱 앱·웹 사용량은 없음). 화면에 범위를 밝힌다.
 */

export const zeroTotals = (): TokenTotals => ({ input: 0, output: 0, cacheWrite: 0, cacheRead: 0 });
export const totalOf = (t: TokenTotals) => t.input + t.output + t.cacheWrite + t.cacheRead;

interface Msg {
  usage: TokenTotals;
  model?: string;
  sub: boolean;
}

function toTotals(u: Record<string, unknown>): TokenTotals {
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  return { input: n(u.input_tokens), output: n(u.output_tokens), cacheWrite: n(u.cache_creation_input_tokens), cacheRead: n(u.cache_read_input_tokens) };
}

function add(a: TokenTotals, b: TokenTotals): void {
  a.input += b.input;
  a.output += b.output;
  a.cacheWrite += b.cacheWrite;
  a.cacheRead += b.cacheRead;
}

/** 한 파일을 줄 단위로 읽어 응답 메시지를 모은다. 같은 ID는 마지막 줄 값을 쓴다 */
async function readFile(file: string, sub: boolean, byId: Map<string, Msg>, noId: Msg[]): Promise<boolean> {
  let found = false;
  const rl = readline.createInterface({ input: fs.createReadStream(file, 'utf8'), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.includes('"usage"')) continue;
    let o: { type?: string; message?: { id?: unknown; model?: unknown; usage?: unknown } };
    try {
      o = JSON.parse(line);
    } catch {
      continue; // 쓰는 도중인 마지막 줄
    }
    const m = o.message;
    if (o.type !== 'assistant' || !m || !m.usage || typeof m.usage !== 'object') continue;
    if (m.model === '<synthetic>') continue;
    const msg: Msg = { usage: toTotals(m.usage as Record<string, unknown>), model: typeof m.model === 'string' ? m.model : undefined, sub };
    found = true;
    if (typeof m.id !== 'string') noId.push(msg);
    else {
      const prev = byId.get(m.id);
      byId.set(m.id, prev ? { ...msg, sub: prev.sub } : msg); // 처음 본 파일의 구분을 유지한다
    }
  }
  return found;
}

const listDir = async (p: string) => {
  try {
    return await fs.promises.readdir(p, { withFileTypes: true });
  } catch {
    return [];
  }
};

/** turnsOf: 세션 ID → 대화 턴 수(세션 목록 색인 값) */
export async function scanClaudeTokens(projectsDir: string, turnsOf: (sessionId: string) => number): Promise<ProviderTokens> {
  const byId = new Map<string, Msg>();
  const noId: Msg[] = [];
  const sessions: string[] = [];
  const subFiles: string[] = [];
  let subagentRuns = 0;

  for (const d of await listDir(projectsDir)) {
    if (!d.isDirectory()) continue;
    const dp = path.join(projectsDir, d.name);
    for (const f of await listDir(dp)) {
      const id = f.name.endsWith('.jsonl') ? f.name.slice(0, -6) : f.name;
      if (!UUID_RE.test(id)) continue;
      if (f.isFile() && f.name.endsWith('.jsonl')) {
        try {
          if (await readFile(path.join(dp, f.name), false, byId, noId)) sessions.push(id);
        } catch {
          // 읽는 중 지워진 파일
        }
      } else if (f.isDirectory()) {
        const sd = path.join(dp, f.name, 'subagents');
        for (const s of await listDir(sd)) if (s.isFile() && s.name.endsWith('.jsonl')) subFiles.push(path.join(sd, s.name));
      }
    }
  }
  // 직접 대화를 먼저 읽어 두 곳에 같은 메시지가 있으면 직접 대화로 센다
  for (const f of subFiles) {
    try {
      if (await readFile(f, true, byId, noId)) subagentRuns++;
    } catch {
      // 읽는 중 지워진 파일
    }
  }

  const tokens = zeroTotals();
  const subagent = zeroTotals();
  const models = new Map<string, number>();
  for (const m of [...byId.values(), ...noId]) {
    add(tokens, m.usage);
    if (m.sub) add(subagent, m.usage);
    if (m.model) models.set(m.model, (models.get(m.model) ?? 0) + totalOf(m.usage));
  }
  return {
    agent: 'claude',
    models: [...models].sort((a, b) => b[1] - a[1]).map(([name]) => name),
    tokens,
    subagent,
    sessions: sessions.length,
    turns: sessions.reduce((n, id) => n + turnsOf(id), 0),
    subagentRuns,
  };
}
