import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ClaudeSessionAccumulator, parseClaudeSessionFile } from '../src/core/agents/claude/parser';

// 실제 세션 파일 구조를 본뜬 비식별 샘플 (02-tech-verification의 검증 결과가 케이스 목록이다)
const user = (text: unknown, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ type: 'user', cwd: extra.cwd ?? 'C:\\work\\app', gitBranch: extra.branch ?? 'main', message: { role: 'user', content: text }, ...extra });
const assistant = (id: string | null, model = 'claude-opus-5-5', branch = 'main') =>
  JSON.stringify({ type: 'assistant', cwd: 'C:\\work\\app', gitBranch: branch, message: { ...(id ? { id } : {}), model, role: 'assistant', content: [{ type: 'text', text: 'ok' }] } });
const toolResult = () => JSON.stringify({ type: 'user', cwd: 'C:\\work\\app', message: { role: 'user', content: [{ type: 'tool_result', content: 'x' }] } });

function parse(lines: string[]) {
  const acc = new ClaudeSessionAccumulator();
  lines.forEach((l) => acc.push(l));
  return acc.result('11111111-2222-3333-4444-555555555555', 1000);
}

describe('ClaudeSessionAccumulator', () => {
  it('시작 cwd는 첫 cwd를 쓴다 (도중에 바뀌어도)', () => {
    const r = parse([user('첫 질문', { cwd: 'C:\\work\\app' }), user('다음', { cwd: 'C:\\work\\app\\sub' })]);
    expect(r?.startCwd).toBe('C:\\work\\app');
  });

  it('브랜치는 마지막으로 기록된 값을 쓰고, HEAD는 브랜치 없음으로 본다', () => {
    expect(parse([user('a', { branch: 'main' }), assistant('m1', 'claude-opus-5-5', 'feature/x')])?.branch).toBe('feature/x');
    expect(parse([user('a', { branch: 'main' }), assistant('m1', 'claude-opus-5-5', 'HEAD')])?.branch).toBeUndefined();
  });

  it('대화 턴 = 사람 메시지 + 응답(message.id 중복 제거). 도구 결과·메타·시스템 문구는 세지 않는다', () => {
    const r = parse([
      user('질문 1'),
      assistant('m1'), assistant('m1'), // 한 응답이 여러 줄로 기록됨
      toolResult(),
      assistant('m2'),
      user('<command-name>/clear</command-name>'),
      user('Caveat: ...'),
      JSON.stringify({ type: 'user', isMeta: true, cwd: 'C:\\work\\app', message: { role: 'user', content: '메타' } }),
      user([{ type: 'text', text: '질문 2' }]), // 텍스트 블록 배열 형태
      assistant(null), // id 없는 응답은 줄마다 센다
    ]);
    expect(r?.turnCount).toBe(2 + 2 + 1);
  });

  it('모델은 마지막 응답의 모델을 쓰고 <synthetic>은 무시한다', () => {
    expect(parse([user('a'), assistant('m1', 'claude-opus-5-5'), assistant('m2', '<synthetic>')])?.model).toBe('claude-opus-5-5');
  });

  it('제목 우선순위: 사용자 지정 제목 > 자동 제목 > 첫 프롬프트 첫 줄', () => {
    const base = [user('첫 줄\n둘째 줄')];
    expect(parse(base)?.title).toBe('첫 줄');
    const ai = JSON.stringify({ type: 'ai-title', aiTitle: '자동 제목', sessionId: 'x' });
    const custom = JSON.stringify({ type: 'custom-title', customTitle: '내 제목', sessionId: 'x' });
    expect(parse([...base, ai])?.title).toBe('자동 제목');
    expect(parse([...base, custom, ai])?.title).toBe('내 제목');
  });

  it('사용자 프롬프트가 없으면 "제목 없음"', () => {
    const r = parse([assistant('m1')]);
    expect(r?.title).toBe('제목 없음');
    expect(r?.firstPrompt).toBe('');
  });

  it('cwd가 없는 파일은 세션으로 보지 않는다', () => {
    expect(parse([JSON.stringify({ type: 'ai-title', aiTitle: 't' })])).toBeNull();
  });

  it('깨진 줄은 건너뛴다', () => {
    const r = parse(['{"type":"user","cwd":"C:\\\\a', user('정상')]);
    expect(r?.turnCount).toBe(1);
    expect(r?.startCwd).toBe('C:\\work\\app');
  });

  it('본문 안의 같은 문자열(이스케이프된 따옴표)에 속지 않는다', () => {
    const tricky = user('설명: \"type\":\"assistant\" 와 \"gitBranch\":\"evil\"', { branch: 'main' });
    const r = parse([tricky]);
    expect(r?.turnCount).toBe(1);
    expect(r?.branch).toBe('main');
  });

  it('긴 제목과 프롬프트는 자른다', () => {
    const r = parse([user('가'.repeat(1000))]);
    expect(Array.from(r!.title).length).toBe(81);
    expect(Array.from(r!.firstPrompt).length).toBe(501);
  });
});

describe('parseClaudeSessionFile', () => {
  it('청크 경계에 걸친 한글·CRLF 줄을 올바르게 읽는다', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-'));
    const file = path.join(dir, 's.jsonl');
    const filler = JSON.stringify({ type: 'attachment', data: 'x'.repeat(300 * 1024) }); // 256KB 청크를 넘긴다
    fs.writeFileSync(file, [filler, user('한글 프롬프트 테스트'), assistant('m1')].join('\r\n'));
    const r = await parseClaudeSessionFile(file, 'id', 5);
    expect(r?.title).toBe('한글 프롬프트 테스트');
    expect(r?.turnCount).toBe(2);
    expect(r?.lastActivityAt).toBe(5);
    fs.rmSync(dir, { recursive: true });
  });
});
