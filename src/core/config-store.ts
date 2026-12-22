import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { dirCache } from './dir-cache';
import { PANEL_WIDTH_MAX, ZOOM_MAX, ZOOM_MIN, type AddPackageResult, type DeepPartial, type PackageInfo, type Settings } from '../shared/protocol';

interface StoredPackage {
  id: string;
  path: string;
  addedAt: number;
}

interface ConfigFile {
  version: 1;
  packages: StoredPackage[];
  settings: Settings;
}

/** 첫 실행 언어는 OS 언어를 따른다(한국어가 아니면 영어) */
const osLanguage = (): Settings['language'] => (Intl.DateTimeFormat().resolvedOptions().locale.toLowerCase().startsWith('ko') ? 'ko' : 'en');

export const DEFAULT_SETTINGS: Settings = {
  theme: 'dark',
  language: osLanguage(),
  zoom: 100,
  terminal: { shellId: 'default', customPath: '' },
  agentVisible: { claude: true, codex: true, gemini: true },
  notifications: { enabled: true, done: true, input: true, sound: 'system' },
  // 미결 16 결정: 기본은 '에이전트'(작업 중에만 절전·화면 꺼짐을 막는다)
  sleep: 'agent',
  layout: { leftWidth: 0, rightWidth: 0, leftHidden: false, rightHidden: false, splitRatio: 0 },
  workspacePath: '',
  lastPickDir: '',
  // 미결 13 결정: 사용량 API 직접 조회, 기본 켜짐
  usage: { serverQuery: true },
  // 토큰 추적은 사용자가 공급자 카드에서 켠다(F5-5)
  tokenTracking: { claude: false, codex: false, gemini: false },
  update: { check: true },
};

/** 사람이 읽고 고칠 수 있는 작은 JSON에 패키지 목록과 설정을 둔다 (03-architecture 5장) */
export class ConfigStore {
  private data: ConfigFile;
  private readonly file: string;

  constructor(
    dir: string,
    private readonly normalize: (p: string) => string,
    private readonly log: (msg: string) => void = () => {},
  ) {
    this.file = path.join(dir, 'config.json');
    this.data = this.load();
  }

  private load(): ConfigFile {
    const fresh: ConfigFile = { version: 1, packages: [], settings: structuredClone(DEFAULT_SETTINGS) };
    let text: string;
    try {
      text = fs.readFileSync(this.file, 'utf8');
    } catch {
      return fresh; // 첫 실행
    }
    try {
      const o = JSON.parse(text) as Partial<ConfigFile>;
      return {
        version: 1,
        packages: Array.isArray(o.packages) ? o.packages.filter((p) => p && typeof p.path === 'string' && typeof p.id === 'string') : [],
        settings: mergeSettings(DEFAULT_SETTINGS, (o.settings ?? {}) as DeepPartial<Settings>),
      };
    } catch {
      // 손상된 설정은 백업으로 남기고 기본값으로 시작한다
      const backup = `${this.file}.broken-${Date.now()}`;
      try {
        fs.renameSync(this.file, backup);
      } catch {
        // 백업 실패는 무시하고 기본값으로 진행
      }
      this.log(`설정 파일을 읽지 못해 기본값으로 시작합니다. 백업: ${backup}`);
      return fresh;
    }
  }

  /** 임시 파일에 쓴 뒤 이름을 바꿔 중간에 끊겨도 파일이 깨지지 않게 한다 */
  private save(): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
    fs.renameSync(tmp, this.file);
  }

  get settings(): Settings {
    return structuredClone(this.data.settings);
  }

  updateSettings(patch: DeepPartial<Settings>): Settings {
    this.data.settings = mergeSettings(this.data.settings, patch);
    this.save();
    return this.settings;
  }

  /** 정규화한 패키지 경로 목록 (세션 매칭용) */
  packageKeys(): Map<string, string> {
    return new Map(this.data.packages.map((p) => [this.normalize(p.path), p.id]));
  }

  listPackages(): PackageInfo[] {
    const names = displayNames(this.data.packages.map((p) => p.path));
    return this.data.packages.map((p, i) => ({
      id: p.id,
      path: p.path,
      displayName: names[i],
      addedAt: p.addedAt,
      missing: !dirCache.isDir(p.path),
    }));
  }

  addPackage(rawPath: string): AddPackageResult {
    const abs = path.resolve(rawPath);
    if (this.data.packages.some((p) => this.normalize(p.path) === this.normalize(abs))) {
      return { ok: false, reason: 'duplicate', path: abs };
    }
    if (!isDirectory(abs)) return { ok: false, reason: 'notDirectory', path: abs };
    try {
      fs.readdirSync(abs);
    } catch {
      return { ok: false, reason: 'unreadable', path: abs };
    }
    const stored: StoredPackage = { id: randomUUID(), path: abs, addedAt: Date.now() };
    this.data.packages.push(stored);
    dirCache.clear(); // 방금 확인한 폴더가 예전 '없음' 값으로 보이지 않게 한다
    this.save();
    return { ok: true, pkg: this.listPackages().find((p) => p.id === stored.id)! };
  }

  /** 목록에서만 제거한다. 실제 폴더와 세션 파일은 건드리지 않는다 (F2-2) */
  removePackage(id: string): void {
    this.data.packages = this.data.packages.filter((p) => p.id !== id);
    this.save();
  }
}

function isDirectory(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** 표시명: 경로의 마지막 폴더명. 이름이 겹치면 상위 폴더를 붙인다 (예: cdp/cdp_api) */
export function displayNames(paths: string[]): string[] {
  const parts = paths.map((p) => p.split(/[\\/]+/).filter(Boolean));
  const last = parts.map((ps) => ps.at(-1) ?? '');
  const count = new Map<string, number>();
  for (const n of last) count.set(n.toLowerCase(), (count.get(n.toLowerCase()) ?? 0) + 1);
  return parts.map((ps, i) => ((count.get(last[i].toLowerCase()) ?? 0) > 1 ? ps.slice(-2).join('/') : last[i]));
}

function mergeSettings(base: Settings, patch: DeepPartial<Settings>): Settings {
  const out = structuredClone(base);
  if (patch.theme === 'dark' || patch.theme === 'light') out.theme = patch.theme;
  if (patch.language === 'ko' || patch.language === 'en') out.language = patch.language;
  if (typeof patch.zoom === 'number' && Number.isFinite(patch.zoom)) out.zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(patch.zoom / 10) * 10));
  if (patch.terminal) {
    if (typeof patch.terminal.shellId === 'string') out.terminal.shellId = patch.terminal.shellId;
    if (typeof patch.terminal.customPath === 'string') out.terminal.customPath = patch.terminal.customPath;
  }
  if (patch.agentVisible) {
    for (const k of ['claude', 'codex', 'gemini'] as const) {
      if (typeof patch.agentVisible[k] === 'boolean') out.agentVisible[k] = patch.agentVisible[k]!;
    }
  }
  if (patch.notifications) {
    for (const k of ['enabled', 'done', 'input'] as const) {
      if (typeof patch.notifications[k] === 'boolean') out.notifications[k] = patch.notifications[k]!;
    }
    if (patch.notifications.sound === 'mute' || patch.notifications.sound === 'system') out.notifications.sound = patch.notifications.sound;
  }
  if (patch.sleep === 'on' || patch.sleep === 'agent' || patch.sleep === 'off') out.sleep = patch.sleep;
  if (patch.layout) {
    for (const k of ['leftWidth', 'rightWidth'] as const) {
      const v = patch.layout[k];
      if (typeof v === 'number' && Number.isFinite(v)) out.layout[k] = Math.min(PANEL_WIDTH_MAX, Math.max(0, Math.round(v)));
    }
    for (const k of ['leftHidden', 'rightHidden'] as const) {
      if (typeof patch.layout[k] === 'boolean') out.layout[k] = patch.layout[k]!;
    }
    const ratio = patch.layout.splitRatio;
    if (typeof ratio === 'number' && Number.isFinite(ratio)) out.layout.splitRatio = Math.min(100, Math.max(0, Math.round(ratio)));
  }
  if (typeof patch.workspacePath === 'string') out.workspacePath = patch.workspacePath.trim();
  if (typeof patch.lastPickDir === 'string') out.lastPickDir = patch.lastPickDir;
  if (typeof patch.usage?.serverQuery === 'boolean') out.usage.serverQuery = patch.usage.serverQuery;
  if (patch.tokenTracking) {
    for (const k of ['claude', 'codex', 'gemini'] as const) {
      if (typeof patch.tokenTracking[k] === 'boolean') out.tokenTracking[k] = patch.tokenTracking[k]!;
    }
  }
  if (typeof patch.update?.check === 'boolean') out.update.check = patch.update.check;
  return out;
}
