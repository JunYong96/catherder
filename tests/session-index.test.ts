import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AgentAdapter, ParsedSession, SessionFileRef } from '../src/core/agents/types';
import { normalizeWinPath } from '../src/core/platform/win32';
import { SessionIndex } from '../src/core/session-index';

/** 파일 목록과 파싱 결과를 직접 정하는 가짜 어댑터 */
function fakeAdapter(files: Map<string, { ref: SessionFileRef; parsed: ParsedSession | null | Error }>) {
  let parseCount = 0;
  const adapter: AgentAdapter = {
    id: 'claude',
    cliName: 'claude',
    detect: () => ({ installed: true, onPath: true }),
    listSessionFiles: async () => [...files.values()].map((f) => f.ref),
    parseSession: async (ref) => {
      parseCount++;
      const p = files.get(ref.file)!.parsed;
      if (p instanceof Error) throw p;
      return p;
    },
    watchRoots: () => [],
    liveStatus: async () => ({ available: true, sessions: [] }),
    resumeArgs: (id) => ['--resume', id],
  };
  return { adapter, parses: () => parseCount };
}

const session = (id: string, cwd: string, title: string, last: number, extra: Partial<ParsedSession> = {}): ParsedSession => ({
  id, startCwd: cwd, title, firstPrompt: `${title} 프롬프트`, turnCount: 3, lastActivityAt: last, ...extra,
});

describe('파일 변경 감지 후 다시 파싱', () => {
  it('큰 파일(1MB 이상)도 연달아 바뀌면 매번 바로 다시 파싱한다', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-idx-'));
    const root = path.join(dir, 'projects');
    const file = path.join(root, 'proj', 'big.jsonl');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'x'.repeat(2 * 1024 * 1024));
    const files = new Map<string, { ref: SessionFileRef; parsed: ParsedSession | null | Error }>();
    files.set(file, { ref: { file, mtimeMs: 0, size: 0 }, parsed: session('big', 'C:\work\app', '큰 세션', 1) });
    const { adapter, parses } = fakeAdapter(files);
    const idx = new SessionIndex(path.join(dir, 'index.db'), [adapter], normalizeWinPath, () => {}, () => {});
    // 감시자가 알린 것처럼 변경을 넣고, 1.5초 모으기를 기다리지 않고 바로 처리한다
    const changed = async () => {
      (idx as unknown as { onFsEvent: (a: AgentAdapter, r: string, n: string) => void }).onFsEvent(adapter, root, path.join('proj', 'big.jsonl'));
      await (idx as unknown as { flushPending: () => Promise<void> }).flushPending();
    };
    await changed();
    expect(parses()).toBe(1);
    fs.appendFileSync(file, 'y');
    await changed();
    expect(parses()).toBe(2); // 직전 파싱 직후라도 미루지 않는다
    fs.appendFileSync(file, 'z');
    await changed();
    expect(parses()).toBe(3);
    idx.close();
    fs.rmSync(dir, { recursive: true });
  });
});

describe('SessionIndex', () => {
  it('스캔·매칭·검색·변경분 갱신·실패 집계', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-idx-'));
    const files = new Map<string, { ref: SessionFileRef; parsed: ParsedSession | null | Error }>();
    const add = (file: string, parsed: ParsedSession | null | Error, mtime = 1) => files.set(file, { ref: { file, mtimeMs: mtime, size: 10 }, parsed });
    add('a.jsonl', session('a', 'C:\\Work\\App', '리팩터링 베이스 작업', 100, { branch: 'main' }));
    add('b.jsonl', session('b', 'c:/work/app/', '버그 수정', 200, { model: 'claude-opus-5-5' }));
    add('c.jsonl', session('c', 'C:\\work\\app\\sub', '하위 폴더 세션', 300)); // 하위 폴더는 매칭되지 않는다 (F2-6)
    add('d.jsonl', null); // 세션으로 볼 수 없는 파일
    add('e.jsonl', Object.assign(new Error('busy'), { code: 'EBUSY' })); // 읽기 실패
    const { adapter, parses } = fakeAdapter(files);
    let progress = { failedCount: -1 };
    const idx = new SessionIndex(path.join(dir, 'index.db'), [adapter], normalizeWinPath, () => {}, (p) => (progress = p));

    await idx.scan();
    const base = { cwds: [normalizeWinPath('C:\\work\\app')], agents: ['claude' as const], text: '', alsoCwds: [], alsoAgents: [] };
    expect(idx.query(base).map((s) => s.id)).toEqual(['b', 'a']); // 최근 활동순
    expect(progress.failedCount).toBe(1);

    // 한글 2글자·단어 중간 검색 (LIKE)
    expect(idx.query({ ...base, text: '리팩' }).map((s) => s.id)).toEqual(['a']);
    expect(idx.query({ ...base, text: '베이스' }).map((s) => s.id)).toEqual(['a']);
    expect(idx.query({ ...base, text: 'opus' }).map((s) => s.id)).toEqual(['b']);
    expect(idx.query({ ...base, text: '100%' })).toEqual([]); // LIKE 특수문자는 글자 그대로
    expect(idx.query({ ...base, text: 'claude', alsoAgents: ['claude'] })).toHaveLength(2);

    // 바뀌지 않은 파일은 다시 파싱하지 않는다
    const before = parses();
    await idx.scan();
    expect(parses()).toBe(before);

    // 바뀐 파일만 다시 파싱하고, 사라진 파일은 지운다
    add('a.jsonl', session('a', 'C:\\work\\app', '제목 바뀜', 400), 2);
    files.delete('b.jsonl');
    await idx.scan();
    expect(parses()).toBe(before + 1);
    expect(idx.query(base).map((s) => [s.id, s.title])).toEqual([['a', '제목 바뀜']]);
    expect(idx.findById('a')?.startCwd).toBe('C:\\work\\app');
    idx.close();

    // 다시 열면 캐시에서 바로 읽힌다
    const idx2 = new SessionIndex(path.join(dir, 'index.db'), [adapter], normalizeWinPath, () => {}, () => {});
    expect(idx2.query(base)).toHaveLength(1);
    idx2.close();
    fs.rmSync(dir, { recursive: true });
  });

  it('워크스페이스 접두어: 경로 자체와 그 아래 모든 폴더, 이름이 비슷한 형제 폴더는 제외, 하위 경로로 검색', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-idx-'));
    const files = new Map<string, { ref: SessionFileRef; parsed: ParsedSession | null | Error }>();
    const add = (file: string, parsed: ParsedSession) => files.set(file, { ref: { file, mtimeMs: 1, size: 10 }, parsed });
    add('r.jsonl', session('r', 'C:\\Work', '루트', 100));
    add('a.jsonl', session('a', 'C:\\work\\App', '앱', 200));
    add('d.jsonl', session('d', 'c:/work/etc/claude-monitoring', '모니터', 300));
    add('x.jsonl', session('x', 'C:\\Workspace2\\other', '형제 폴더', 400)); // 'C:\work'로 시작하지만 하위가 아니다
    add('y.jsonl', session('y', 'D:\\work\\app', '다른 드라이브', 500));
    const { adapter } = fakeAdapter(files);
    const idx = new SessionIndex(path.join(dir, 'index.db'), [adapter], normalizeWinPath, () => {}, () => {});
    await idx.scan();
    const root = normalizeWinPath('C:\\work\\');
    const q = { cwds: [root], cwdPrefix: root + '\\', agents: ['claude' as const], text: '', alsoCwds: [], alsoAgents: [] };
    expect(idx.query(q).map((s) => s.id)).toEqual(['d', 'a', 'r']);
    expect(idx.query({ ...q, text: 'monitor' }).map((s) => s.id)).toEqual(['d']); // 하위 경로로 검색
    expect(idx.query({ ...q, text: 'work' })).toEqual([]); // 워크스페이스 경로 자체는 검색 대상이 아니다
    expect(idx.query({ ...q, text: '_' })).toEqual([]); // LIKE 특수문자는 글자 그대로
    idx.close();
    fs.rmSync(dir, { recursive: true });
  });
});
