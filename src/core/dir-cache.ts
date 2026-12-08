import fs from 'node:fs';

const TTL_MS = 30_000;

/**
 * 폴더 존재 여부 캐시. 목록을 갱신할 때마다(작업 중이면 몇 초마다) 패키지·폴더마다 동기 stat을 하지 않게 한다.
 * 끊긴 네트워크 드라이브는 stat 한 번이 몇 초씩 걸려 그동안 Core(터미널 출력 포함)가 멈춘다.
 * 표시용(missing 표시)으로만 쓴다. 재개·추가처럼 정확해야 하는 검사는 직접 stat한다
 */
export class DirCache {
  private entries = new Map<string, { ok: boolean; at: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  isDir(p: string): boolean {
    const e = this.entries.get(p);
    const t = this.now();
    if (e && t - e.at < TTL_MS) return e.ok;
    let ok = false;
    try {
      ok = fs.statSync(p).isDirectory();
    } catch {
      // 없거나 읽을 수 없음
    }
    this.entries.set(p, { ok, at: t });
    return ok;
  }

  /** 수동 새로고침·패키지 변경 시 비운다 */
  clear(): void {
    this.entries.clear();
  }
}

export const dirCache = new DirCache();
