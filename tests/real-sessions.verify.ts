// 실제 Claude 세션 파일로 파서를 검증한다 (03-architecture 6.1: 전체 JSON 파싱 결과와 자동 비교).
// 실행: npm run verify:parser   ※ 세션 내용은 출력하지 않는다. 일치 건수와 불일치한 필드 이름만 출력한다.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { parseClaudeSessionFile } from '../src/core/agents/claude/parser';

const root = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');

type Content = unknown;
const textOf = (c: Content): string =>
  typeof c === 'string' ? c : Array.isArray(c) ? c.filter((x) => x?.type === 'text').map((x) => x.text).join(' ') : '';
const human = (t: string) => !!t && !t.startsWith('<') && !t.startsWith('Caveat');

/** 기준값: 모든 줄을 JSON 파싱해서 구한다 */
function truth(file: string) {
  let cwd: string | undefined, branch: string | undefined, model: string | undefined, prompt: string | undefined;
  let custom: string | undefined, ai: string | undefined, humans = 0, noId = 0;
  const ids = new Set<string>();
  for (const l of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!l) continue;
    let o;
    try {
      o = JSON.parse(l);
    } catch {
      continue;
    }
    if (cwd === undefined && typeof o.cwd === 'string' && o.cwd) cwd = o.cwd;
    if (typeof o.gitBranch === 'string') branch = o.gitBranch;
    if (o.type === 'assistant') {
      if (o.message?.id) ids.add(o.message.id);
      else noId++;
      if (o.message?.model && o.message.model !== '<synthetic>') model = o.message.model;
    } else if (o.type === 'user' && !o.isMeta) {
      const c = o.message?.content;
      if (Array.isArray(c) && c.some((x) => x?.type === 'tool_result')) continue;
      const t = textOf(c).trim();
      if (!human(t)) continue;
      humans++;
      if (prompt === undefined && o.message?.role === 'user') prompt = t;
    } else if (o.type === 'custom-title' && o.customTitle?.trim()) custom = o.customTitle.trim();
    else if (o.type === 'ai-title' && o.aiTitle?.trim()) ai = o.aiTitle.trim();
  }
  return { cwd, branch: branch && branch !== 'HEAD' ? branch : undefined, model, prompt: prompt ?? '', turns: humans + ids.size + noId, title: custom ?? ai };
}

it('실제 세션 파일: 파서 결과가 전체 JSON 파싱과 같다', async () => {
  if (!fs.existsSync(root)) return console.log('Claude 세션 폴더가 없어 건너뜀');
  const files = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory())
    .flatMap((d) => fs.readdirSync(path.join(root, d.name)).filter((f) => f.endsWith('.jsonl')).map((f) => path.join(root, d.name, f)));
  const mismatch: Record<string, number> = {};
  const t0 = performance.now();
  let compared = 0;
  for (const f of files) {
    const t = truth(f);
    const r = await parseClaudeSessionFile(f, 'x', 0);
    if (!t.cwd) {
      if (r !== null) mismatch.nullExpected = (mismatch.nullExpected ?? 0) + 1;
      continue;
    }
    compared++;
    const checks: [string, unknown, unknown][] = [
      ['startCwd', r?.startCwd, t.cwd],
      ['branch', r?.branch, t.branch],
      ['model', r?.model, t.model],
      ['turnCount', r?.turnCount, t.turns],
      ['firstPrompt', r?.firstPrompt.replace(/…$/, ''), t.prompt.slice(0, r?.firstPrompt.replace(/…$/, '').length)],
    ];
    if (t.title) checks.push(['title(제목줄)', r?.title.replace(/…$/, ''), t.title.slice(0, r?.title.replace(/…$/, '').length)]);
    for (const [k, a, b] of checks) if (a !== b) mismatch[k] = (mismatch[k] ?? 0) + 1;
  }
  console.log(`세션 파일 ${files.length}개 (비교 ${compared}개), 파서 ${Math.round(performance.now() - t0)}ms(기준 파싱 포함), 불일치:`, mismatch);
  expect(mismatch).toEqual({});
}, 120_000);
