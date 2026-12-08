import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DirCache } from '../src/core/dir-cache';

describe('폴더 존재 여부 캐시', () => {
  it('30초 동안은 캐시 값을 쓰고, 지나거나 비우면 다시 확인한다', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-dc-'));
    let now = 0;
    const c = new DirCache(() => now);
    expect(c.isDir(dir)).toBe(true);
    fs.rmSync(dir, { recursive: true });
    now = 29_999;
    expect(c.isDir(dir)).toBe(true); // 아직 캐시
    now = 30_000;
    expect(c.isDir(dir)).toBe(false); // 만료 후 다시 확인
    fs.mkdirSync(dir);
    expect(c.isDir(dir)).toBe(false);
    c.clear();
    expect(c.isDir(dir)).toBe(true);
    fs.rmSync(dir, { recursive: true });
  });
});
