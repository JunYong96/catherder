import { basename } from 'node:path';
import { app, net } from 'electron';
import { autoUpdater, type ProgressInfo } from 'electron-updater';
import type { UpdateState } from '../shared/protocol';
import { UPDATE_PUBLIC_KEY_PEM } from './update-key';
import { verifyUpdateSignature } from './update-verify';

// 앱 업데이트 (planning/08-auto-update.md).
// - 새 버전 확인은 자동(시작 5초 뒤, 이후 6시간마다)이지만 다운로드와 설치는 사용자가 눌렀을 때만 한다.
// - 받은 설치 파일은 서명을 확인한 뒤에만 설치할 수 있다. electron-updater의 자동 설치는 모두 끈다.

/** 업데이트를 받아 오는 저장소. electron-builder.yml의 publish와 같아야 한다. 설정으로 바꿀 수 없게 상수로 둔다 */
const REPO = { owner: 'JunYong96', repo: 'catherder' };

/**
 * 시험 빌드 전용 주소(electron.vite.config.ts의 define). 비어 있지 않으면 확인과 서명 파일 요청을 이 주소로 보낸다.
 * 실행 중에는 바꿀 수 없고, 배포 빌드에서는 빈 문자열이다.
 */
declare const __UPDATE_TEST_FEED__: string;
const TEST_FEED: string = __UPDATE_TEST_FEED__;
const FIRST_CHECK_MS = 5_000;
const CHECK_INTERVAL_MS = 6 * 60 * 60_000;
const SIGNATURE_TIMEOUT_MS = 15_000;
/** 서명 파일은 Base64 88자다. 이보다 훨씬 크면 서명 파일이 아니다 */
const SIGNATURE_MAX_CHARS = 1024;
/** 릴리스 태그는 v<버전>. 서명 파일 주소를 만들 때 쓰므로 일반 버전 형식만 받는다 */
const VERSION_RE = /^\d+\.\d+\.\d+$/;

export interface UpdaterDeps {
  log: (msg: string) => void;
  /** 설정의 update.check */
  isAutoCheckOn: () => Promise<boolean>;
  /** 상태가 바뀔 때마다 부른다 */
  onState: (state: UpdateState) => void;
}

const firstLine = (e: unknown): string => String((e as Error)?.message ?? e).split('\n')[0].slice(0, 200);

export class UpdateService {
  private state: UpdateState;
  private timers: NodeJS.Timeout[] = [];

  constructor(
    private readonly d: UpdaterDeps,
    private readonly publicKeyPem: string = UPDATE_PUBLIC_KEY_PEM,
    packaged: boolean = app.isPackaged,
    platform: NodeJS.Platform = process.platform,
  ) {
    const keyOk = publicKeyPem.includes('BEGIN PUBLIC KEY');
    // macOS 앱은 개발자 인증서로 서명하지 않아 앱 안에서 업데이트를 설치할 수 없다
    this.state = { enabled: packaged && keyOk && platform !== 'darwin', phase: 'idle' };
    if (!this.state.enabled) {
      d.log(`업데이트 기능 꺼짐 (설치된 앱=${packaged}, 서명 키=${keyOk}, OS=${platform})`);
      return;
    }
    // 자동 다운로드·종료 시 자동 설치·다운그레이드·시험판은 쓰지 않는다
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.allowDowngrade = false;
    autoUpdater.allowPrerelease = false;
    // 설치 폴더의 app-update.yml은 사용자가 고칠 수 있으므로 주소는 코드의 상수를 쓴다
    if (TEST_FEED) {
      d.log('업데이트 시험 주소를 사용하는 빌드');
      autoUpdater.setFeedURL({ provider: 'generic', url: TEST_FEED });
    } else {
      autoUpdater.setFeedURL({ provider: 'github', ...REPO });
    }
    autoUpdater.logger = {
      info: () => undefined,
      warn: (m) => d.log(`[업데이트] ${firstLine(m)}`),
      error: (m) => d.log(`[업데이트] ${firstLine(m)}`),
    };
  }

  getState(): UpdateState {
    return this.state;
  }

  /** 앱 시작 5초 뒤 한 번, 이후 6시간마다 자동 확인한다(설정이 꺼져 있으면 건너뛴다) */
  start(): void {
    if (!this.state.enabled) return;
    const auto = async () => {
      if (!(await this.d.isAutoCheckOn().catch(() => false))) return;
      await this.check(false);
    };
    this.timers.push(setTimeout(() => void auto(), FIRST_CHECK_MS), setInterval(() => void auto(), CHECK_INTERVAL_MS));
    for (const t of this.timers) t.unref();
  }

  stop(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }

  /** manual=사용자가 '지금 확인'을 누름. 자동 확인의 실패는 화면에 알리지 않고 로그만 남긴다 */
  async check(manual: boolean): Promise<void> {
    if (!this.state.enabled || ['checking', 'downloading', 'ready'].includes(this.state.phase)) return;
    const before = this.state;
    this.set({ phase: 'checking', problem: undefined, upToDate: undefined });
    try {
      const r = await autoUpdater.checkForUpdates();
      const checkedAt = Date.now();
      if (r?.isUpdateAvailable && r.updateInfo?.version) this.set({ phase: 'available', version: r.updateInfo.version, checkedAt });
      else this.set({ phase: 'idle', version: undefined, checkedAt, upToDate: true });
    } catch (err) {
      this.d.log(`업데이트 확인 실패: ${firstLine(err)}`);
      if (manual) this.set({ phase: 'error', problem: 'network' });
      else this.set({ ...before }); // 자동 확인이 실패해도 이미 알고 있던 '새 버전 있음'은 그대로 둔다
    }
  }

  /** 새 버전을 받고 서명을 확인한다. 통과하면 ready가 되고, 그때만 installNow가 동작한다 */
  async download(): Promise<void> {
    const { phase, version } = this.state;
    if (phase !== 'available' || !version) return;
    this.set({ phase: 'downloading', percent: 0, problem: undefined });
    let last = -1;
    const onProgress = (p: ProgressInfo) => {
      const percent = Math.floor(p.percent);
      if (percent !== last) {
        last = percent;
        this.set({ percent });
      }
    };
    autoUpdater.on('download-progress', onProgress);
    try {
      const files = await autoUpdater.downloadUpdate();
      if (await this.verify(files[0], version)) this.set({ phase: 'ready', percent: undefined });
      else this.set({ phase: 'error', problem: 'verify', percent: undefined });
    } catch (err) {
      this.d.log(`업데이트 다운로드 실패: ${firstLine(err)}`);
      this.set({ phase: 'error', problem: 'network', percent: undefined });
    } finally {
      autoUpdater.off('download-progress', onProgress);
    }
  }

  /**
   * 설치 프로그램을 실행하고 앱을 종료한다. 서명을 확인한 ready 상태에서만 동작한다.
   * 설치 프로그램은 실행 즉시 설치 폴더의 프로세스를 정리하려 하므로(planning/09 5장),
   * 호출하기 전에 세션 종료와 Core 종료를 모두 끝내야 한다.
   */
  installNow(): boolean {
    if (this.state.phase !== 'ready') return false;
    try {
      this.d.log(`업데이트 설치 시작 (v${this.state.version})`);
      autoUpdater.quitAndInstall(true, true); // 조용히 설치하고 끝나면 앱을 다시 실행
      return true;
    } catch (err) {
      this.d.log(`업데이트 설치 시작 실패: ${firstLine(err)}`);
      this.set({ phase: 'error', problem: 'install' });
      return false;
    }
  }

  private async verify(file: string | undefined, version: string): Promise<boolean> {
    if (!file || !VERSION_RE.test(version)) return false;
    const fileName = basename(file);
    const url = TEST_FEED
      ? `${TEST_FEED}${encodeURIComponent(fileName)}.sig`
      : `https://github.com/${REPO.owner}/${REPO.repo}/releases/download/v${version}/${encodeURIComponent(fileName)}.sig`;
    const res = await net.fetch(url, { signal: AbortSignal.timeout(SIGNATURE_TIMEOUT_MS) });
    if (!res.ok) {
      this.d.log(`서명 파일을 받지 못함 (HTTP ${res.status})`);
      return false;
    }
    const signatureBase64 = await res.text();
    if (signatureBase64.length > SIGNATURE_MAX_CHARS) return false;
    const ok = await verifyUpdateSignature({ filePath: file, version, fileName, signatureBase64, publicKeyPem: this.publicKeyPem });
    if (!ok) this.d.log('서명 검증 실패: 설치하지 않음');
    return ok;
  }

  private set(patch: Partial<UpdateState>): void {
    this.state = { ...this.state, ...patch };
    this.d.onState(this.state);
  }
}
