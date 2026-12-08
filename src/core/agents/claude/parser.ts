import fs from 'node:fs';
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

  /** 쓰는 중인 마지막 줄을 상태에 넣지 않고 결과에만 반영하려고 복제한다 */
  clone(): ClaudeSessionAccumulator {
    const c = Object.assign(new ClaudeSessionAccumulator(), this);
    c.assistantIds = new Set(this.assistantIds);
    return c;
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

/** 이어서 파싱할 때 확인하는 직전 바이트 수. 파일이 다시 쓰였는지 알아보는 용도 */
const CHECK_BYTES = 64;

/**
 * 이어서 파싱하기 위한 상태. 세션 파일은 끝에 덧붙기만 하므로 마지막 줄바꿈까지 읽은 누적기를 남겨 두고
 * 다음에는 그 뒤만 읽는다. 쓰는 중인 마지막 줄(줄바꿈 전)은 상태에 넣지 않는다
 */
export interface ClaudeParseState {
  acc: ClaudeSessionAccumulator;
  /** 마지막 줄바꿈 바로 뒤의 바이트 위치 */
  offset: number;
  /** offset 직전 바이트(최대 CHECK_BYTES). 이어 읽기 전에 그대로인지 확인한다 */
  check: Buffer;
}

/** 파일을 통째로 메모리에 올리지 않고 스트림으로 읽는다 */
export async function parseClaudeSessionFile(file: string, id: string, lastActivityAt: number): Promise<ParsedSession | null> {
  return (await parseClaudeSessionIncremental(file, id, lastActivityAt)).session;
}

/**
 * prev가 있고 파일이 그 뒤로 덧붙기만 했으면 늘어난 부분만 읽는다. 아니면 처음부터 읽는다.
 * 돌려준 state를 다음 호출에 넘긴다
 */
export async function parseClaudeSessionIncremental(
  file: string, id: string, lastActivityAt: number, prev?: ClaudeParseState,
): Promise<{ session: ParsedSession | null; state: ClaudeParseState; bytesRead: number }> {
  const base = prev && (await stillAppendOnly(file, prev)) ? prev : undefined;
  const acc = base ? base.acc : new ClaudeSessionAccumulator();
  let offset = base ? base.offset : 0;
  let check = base ? base.check : Buffer.alloc(0);
  let bytesRead = 0;
  // 줄바꿈 경계에서만 문자열로 바꾸므로 여러 바이트 글자가 청크 경계에 걸려도 깨지지 않는다
  let pending: Buffer = Buffer.alloc(0);
  await new Promise<void>((resolve, reject) => {
    const stream = fs.createReadStream(file, { start: offset, highWaterMark: 256 * 1024 });
    stream.on('data', (chunk) => {
      const c = chunk as Buffer;
      bytesRead += c.length;
      const buf = pending.length ? Buffer.concat([pending, c]) : c;
      const nl = buf.lastIndexOf(10);
      if (nl < 0) {
        pending = buf;
        return;
      }
      for (const l of buf.toString('utf8', 0, nl).split('\n')) acc.push(l.endsWith('\r') ? l.slice(0, -1) : l);
      offset += nl + 1;
      check = Buffer.from(buf.subarray(Math.max(0, nl + 1 - CHECK_BYTES), nl + 1));
      pending = buf.subarray(nl + 1);
    });
    stream.on('error', reject);
    stream.on('end', () => resolve());
  });
  const tail = pending.toString('utf8');
  const tailAcc = tail ? acc.clone() : acc;
  if (tail) tailAcc.push(tail.endsWith('\r') ? tail.slice(0, -1) : tail);
  return { session: tailAcc.result(id, lastActivityAt), state: { acc, offset, check }, bytesRead };
}

/** 파일이 prev 이후 덧붙기만 했는지: 크기가 줄지 않았고 offset 직전 바이트가 그대로다 */
async function stillAppendOnly(file: string, prev: ClaudeParseState): Promise<boolean> {
  const fh = await fs.promises.open(file, 'r');
  try {
    if ((await fh.stat()).size < prev.offset) return false;
    const n = prev.check.length;
    if (!n) return prev.offset === 0;
    const buf = Buffer.alloc(n);
    const { bytesRead } = await fh.read(buf, 0, n, prev.offset - n);
    return bytesRead === n && buf.equals(prev.check);
  } finally {
    await fh.close();
  }
}
