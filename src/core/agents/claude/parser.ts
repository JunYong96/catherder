import fs from 'node:fs';
import { StringDecoder } from 'node:string_decoder';
import type { ParsedSession } from '../types';

const TITLE_MAX = 80;
const PROMPT_MAX = 500;

type Content = unknown;
const textOf = (c: Content): string =>
  typeof c === 'string'
    ? c
    : Array.isArray(c)
      ? c.filter((x) => x && x.type === 'text').map((x) => String(x.text ?? '')).join(' ')
      : '';

/** 사람이 직접 입력한 메시지인지. 시스템이 끼워 넣은 문구(<...>, Caveat...)는 제외한다 */
const isHumanText = (t: string) => !!t && !t.startsWith('<') && !t.startsWith('Caveat');

/** `"key":"value"` 형태의 문자열 값을 이스케이프를 고려해 읽는다. 없으면 undefined */
function stringField(line: string, key: string, from = 0, last = false): string | undefined {
  const needle = `"${key}":"`;
  const at = last ? line.lastIndexOf(needle) : line.indexOf(needle, from);
  if (at < 0 || at < from) return undefined;
  const start = at + needle.length;
  let i = start;
  while (i < line.length) {
    const ch = line.charCodeAt(i);
    if (ch === 92 /* \ */) i += 2;
    else if (ch === 34 /* " */) break;
    else i++;
  }
  try {
    return JSON.parse(line.slice(start - 1, i + 1));
  } catch {
    return undefined;
  }
}

/**
 * Claude 세션 JSONL을 한 줄씩 받아 목록에 필요한 요약을 만든다.
 * 줄 안의 문자열로 후보를 먼저 거르고 필요한 줄만 JSON 파싱한다(스파이크에서 전체 파싱과 108개 전부 일치).
 * 본문 안의 같은 문자열은 따옴표가 이스케이프(\")되어 있어 일치하지 않는다.
 */
export class ClaudeSessionAccumulator {
  private firstCwd?: string;
  private firstPrompt?: string;
  private lastBranch?: string;
  private lastModel?: string;
  private customTitle?: string;
  private aiTitle?: string;
  private humanCount = 0;
  private assistantIds = new Set<string>();
  private assistantNoId = 0;

  push(line: string): void {
    if (!line) return;
    if (this.firstCwd === undefined && line.includes('"cwd":"')) {
      const cwd = this.parse(line)?.cwd;
      if (typeof cwd === 'string' && cwd) this.firstCwd = cwd;
    }
    const branch = stringField(line, 'gitBranch', 0, true);
    if (branch !== undefined) this.lastBranch = branch;

    if (line.includes('"type":"assistant"')) {
      const msgAt = line.indexOf('"message":{');
      const id = msgAt >= 0 ? stringField(line, 'id', msgAt) : undefined;
      if (id) this.assistantIds.add(id);
      else this.assistantNoId++;
      const model = msgAt >= 0 ? stringField(line, 'model', msgAt) : undefined;
      if (model && model !== '<synthetic>') this.lastModel = model;
    } else if (line.includes('"type":"user"') && !line.includes('"tool_result"') && !line.includes('"isMeta":true')) {
      const o = this.parse(line);
      if (o?.type !== 'user' || o.isMeta) return;
      const text = textOf(o.message?.content).trim();
      if (!isHumanText(text)) return;
      this.humanCount++;
      if (this.firstPrompt === undefined && o.message?.role === 'user') this.firstPrompt = text;
    } else if (line.includes('"type":"custom-title"')) {
      const t = this.parse(line)?.customTitle;
      if (typeof t === 'string' && t.trim()) this.customTitle = t.trim();
    } else if (line.includes('"type":"ai-title"')) {
      const t = this.parse(line)?.aiTitle;
      if (typeof t === 'string' && t.trim()) this.aiTitle = t.trim();
    }
  }

  /** 시작 cwd가 없으면 재개·매칭할 수 없으므로 세션으로 보지 않는다(null) */
  /** lastActivityAt: 파일 수정 시각. 줄의 timestamp는 중첩 객체에도 나와 부정확할 수 있어 쓰지 않는다 */
  result(id: string, lastActivityAt: number): ParsedSession | null {
    if (!this.firstCwd) return null;
    const prompt = this.firstPrompt ?? '';
    const firstLine = prompt.split(/\r?\n/).find((l) => l.trim())?.trim() ?? '';
    const rawTitle = this.customTitle ?? this.aiTitle ?? firstLine;
    return {
      id,
      startCwd: this.firstCwd,
      branch: this.lastBranch && this.lastBranch !== 'HEAD' ? this.lastBranch : undefined,
      title: rawTitle ? truncate(rawTitle, TITLE_MAX) : '제목 없음',
      firstPrompt: truncate(prompt, PROMPT_MAX),
      model: this.lastModel,
      turnCount: this.humanCount + this.assistantIds.size + this.assistantNoId,
      lastActivityAt,
    };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private parse(line: string): any {
    try {
      return JSON.parse(line);
    } catch {
      return undefined; // 깨진 줄은 건너뛴다
    }
  }
}

function truncate(s: string, max: number): string {
  const chars = Array.from(s);
  return chars.length > max ? chars.slice(0, max).join('') + '…' : s;
}

/** 파일을 통째로 메모리에 올리지 않고 스트림으로 읽는다 */
export function parseClaudeSessionFile(file: string, id: string, lastActivityAt: number): Promise<ParsedSession | null> {
  return new Promise((resolve, reject) => {
    const acc = new ClaudeSessionAccumulator();
    const decoder = new StringDecoder('utf8');
    let rest = '';
    const stream = fs.createReadStream(file, { highWaterMark: 256 * 1024 });
    stream.on('data', (chunk) => {
      const text = rest + decoder.write(chunk as Buffer);
      const lines = text.split('\n');
      rest = lines.pop() ?? '';
      for (const l of lines) acc.push(l.endsWith('\r') ? l.slice(0, -1) : l);
    });
    stream.on('error', reject);
    stream.on('end', () => {
      acc.push(rest + decoder.end());
      resolve(acc.result(id, lastActivityAt));
    });
  });
}
