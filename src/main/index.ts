import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, Menu, Notification, powerSaveBlocker, shell } from 'electron';
import type { Language, OpenPathResult } from '../shared/protocol';
import { CoreHost } from './core-host';
import { needsConfirm, parseHttpUrl, resolveTarget } from './open-target';
import { UpdateService } from './updater';

const isMac = process.platform === 'darwin';

// 검증·개발용: 실제 사용자 설정을 건드리지 않도록 데이터 폴더를 바꿀 수 있다(중복 실행 잠금도 이 폴더 기준)
if (process.env.CATHERDER_USER_DATA) app.setPath('userData', process.env.CATHERDER_USER_DATA);

// 중복 실행 방지: 두 번째 실행은 기존 창을 앞으로 가져오고 종료한다
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  void main();
}

/** Main이 직접 띄우는 문구. 화면 언어 설정을 따른다 (F5-4) */
const TEXT = {
  ko: {
    coreDied: '내부 프로세스가 반복해서 종료되어 앱을 닫습니다. 로그 폴더를 확인해 주세요.',
    pickFolder: '패키지로 추가할 폴더 선택',
    pickFile: '터미널 프로그램 선택',
    exeFilter: '실행 파일',
    cancel: '취소',
    openRiskyMsg: '이 파일은 열면 프로그램이 실행될 수 있습니다. 출처를 알고 있는 파일만 실행하세요.',
    openRiskyRun: '실행',
  },
  en: {
    coreDied: 'The internal process keeps exiting, so the app will close. Please check the log folder.',
    pickFolder: 'Select a folder to add as a package',
    pickFile: 'Select a terminal program',
    exeFilter: 'Programs',
    cancel: 'Cancel',
    openRiskyMsg: 'Opening this file may run a program. Only run files from a source you trust.',
    openRiskyRun: 'Run',
  },
} satisfies Record<Language, Record<string, string>>;

function createLogger(dir: string): (msg: string) => void {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'main.log');
  try {
    if (fs.statSync(file).size > 5 * 1024 * 1024) fs.renameSync(file, `${file}.old`);
  } catch {
    // 첫 실행
  }
  return (msg) => {
    try {
      fs.appendFileSync(file, `${new Date().toISOString()} ${msg}\n`);
    } catch {
      // 로그 실패는 앱 동작에 영향을 주지 않는다
    }
  };
}

async function main(): Promise<void> {
  if (process.platform === 'win32') app.setAppUserModelId('com.catherder.app');
  await app.whenReady();
  const log = createLogger(path.join(app.getPath('userData'), 'logs'));
  log(`앱 시작 v${app.getVersion()}`);

  let win: BrowserWindow | undefined;
  let allowClose = false;
  let lang: Language = 'ko';
  const text = () => TEXT[lang];
  const refreshLang = async () => {
    const s = await core.request('settings.get', {}).catch(() => undefined);
    if (s) lang = s.language;
    return s;
  };

  const core = new CoreHost(app.getPath('userData'), log, (ok) => {
    if (!win) return;
    if (ok) core.connectRenderer(win.webContents);
    else {
      dialog.showErrorBox('CatHerder', text().coreDied);
      allowClose = true;
      app.quit();
    }
  });
  core.start();

  // 창 제어 버튼까지 직접 그리므로 Windows에서는 메뉴를 쓰지 않는다. macOS는 기본 메뉴(편집 단축키 등)를 유지한다
  if (!isMac) Menu.setApplicationMenu(null);

  app.on('web-contents-created', (_e, wc) => {
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-navigate', (e) => e.preventDefault());
  });

  win = new BrowserWindow({
    width: 1400,
    height: 860,
    minWidth: 820,
    minHeight: 520,
    show: false,
    backgroundColor: '#100f13',
    title: 'CatHerder',
    // Windows는 창 테두리 없이 타이틀바를 직접 그린다. macOS는 신호등 버튼을 남긴다(미결 12)
    ...(isMac ? { titleBarStyle: 'hiddenInset' as const } : { frame: false }),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  const w = win;
  w.once('ready-to-show', () => w.show());
  w.webContents.on('did-finish-load', () => core.connectRenderer(w.webContents));

  // 앱 업데이트 (planning/08-auto-update.md). 설치는 렌더러의 재시작 확인과 세션 정리가 끝난 뒤(app:quit-confirmed)에만 시작한다
  const updater = new UpdateService({
    log,
    isAutoCheckOn: async () => (await core.request('settings.get', {})).update.check,
    onState: (s) => {
      if (!w.isDestroyed()) w.webContents.send('update:state', s);
    },
  });
  ipcMain.handle('update:get-state', () => updater.getState());
  ipcMain.handle('update:check', () => updater.check(true));
  ipcMain.handle('update:download', () => updater.download());
  updater.start();

  if (!app.isPackaged) {
    w.webContents.on('before-input-event', (_e, input) => {
      if (input.type === 'keyDown' && input.key === 'F12') w.webContents.toggleDevTools();
    });
  }
  w.on('maximize', () => w.webContents.send('win:maximized', true));
  w.on('unmaximize', () => w.webContents.send('win:maximized', false));

  // 창 닫기: 렌더러가 실행 중인 에이전트를 확인하고 정상 종료한 뒤 app:quit-confirmed를 보낸다 (F1-5)
  w.on('close', (e) => {
    if (allowClose) return;
    e.preventDefault();
    w.webContents.send('app:close-requested');
  });

  app.on('second-instance', () => {
    if (w.isMinimized()) w.restore();
    w.focus();
  });

  ipcMain.on('win:minimize', () => w.minimize());
  ipcMain.on('win:toggle-maximize', () => (w.isMaximized() ? w.unmaximize() : w.maximize()));
  ipcMain.on('win:close', () => w.close());
  ipcMain.handle('win:is-maximized', () => w.isMaximized());
  ipcMain.on('app:quit-confirmed', async (_e, opts: unknown) => {
    allowClose = true;
    try {
      await core.request('app.shutdown', {}, 3000);
    } catch (err) {
      log(`종료 중 오류: ${(err as Error).message}`);
    }
    // 업데이트 재시작: 설치 프로그램은 실행 즉시 설치 폴더의 프로세스를 정리하려 하므로 세션과 Core 종료가 끝난 뒤에 시작한다.
    // 서명을 확인한 ready 상태가 아니면 설치하지 않고 평소처럼 닫는다
    if ((opts as { update?: unknown } | undefined)?.update === true) {
      if (updater.installNow()) return;
      log('업데이트 설치를 시작하지 못해 앱만 닫음');
    }
    w.close();
  });

  ipcMain.handle('dialog:pick-folder', async () => {
    const settings = await refreshLang();
    const r = await dialog.showOpenDialog(w, {
      title: text().pickFolder,
      properties: ['openDirectory'],
      defaultPath: settings?.lastPickDir || undefined,
    });
    if (r.canceled || !r.filePaths[0]) return null;
    const picked = r.filePaths[0];
    await core.request('settings.set', { patch: { lastPickDir: path.dirname(picked) } }).catch(() => undefined);
    return picked;
  });

  ipcMain.handle('dialog:pick-file', async () => {
    await refreshLang();
    const r = await dialog.showOpenDialog(w, {
      title: text().pickFile,
      properties: ['openFile'],
      filters: process.platform === 'win32' ? [{ name: text().exeFilter, extensions: ['exe', 'cmd', 'bat'] }] : [],
    });
    return r.canceled ? null : (r.filePaths[0] ?? null);
  });

  // 렌더러가 보낸 임의 경로는 열지 않는다. 세션 ID로 Core 인덱스에서 경로를 찾아 연다 (03-architecture 8장)
  ipcMain.handle('shell:open-session-dir', async (_e, sessionId: unknown) => {
    if (typeof sessionId !== 'string') return false;
    const s = await core.request('sessions.get', { id: sessionId }).catch(() => null);
    if (!s) return false;
    return (await shell.openPath(s.startCwd)) === '';
  });

  // 터미널 출력에서 Ctrl+클릭한 링크 열기. 렌더러가 보낸 값은 믿지 않고 여기서 다시 검증한다(open-target.ts).
  // URL은 http(s)만 연다. 경로는 존재를 확인하고, 실행될 수 있는 파일은 Main이 직접 확인창을 띄워 승인을 받아야 연다
  ipcMain.handle('shell:open-url', async (_e, url: unknown) => {
    const href = typeof url === 'string' ? parseHttpUrl(url) : null;
    if (!href) return false;
    try {
      await shell.openExternal(href);
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle('shell:open-path', async (_e, raw: unknown, cwd: unknown): Promise<OpenPathResult> => {
    if (typeof raw !== 'string') return 'notFound';
    const home = os.homedir();
    const target = resolveTarget(raw, typeof cwd === 'string' && path.isAbsolute(cwd) ? cwd : home, home);
    if (!target) return 'notFound';
    let real: string;
    let stat: fs.Stats;
    try {
      real = fs.realpathSync(target);
      stat = fs.statSync(real);
    } catch {
      return 'notFound';
    }
    // 바로가기·심볼릭 링크로 확장자를 가릴 수 있어 원래 이름과 실제 대상을 모두 본다. 실제로 여는 것도 확인한 대상이다
    if (needsConfirm(target, stat, process.platform) || needsConfirm(real, stat, process.platform)) {
      await refreshLang();
      const r = await dialog.showMessageBox(w, {
        type: 'warning',
        title: 'CatHerder',
        message: text().openRiskyMsg,
        detail: real,
        buttons: [text().cancel, text().openRiskyRun],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      });
      if (r.response !== 1) return 'cancelled';
      log(`실행될 수 있는 파일 열기 승인 (${path.extname(real) || '확장자 없음'})`);
    }
    return (await shell.openPath(real)) === '' ? 'opened' : 'failed';
  });

  // 세션 삭제 (F3-6, 미결 19 결정: 휴지통으로 이동). 렌더러는 세션 ID만 보내고, 지울 파일은 Core가 정한다
  ipcMain.handle('session:trash', async (_e, sessionId: unknown) => {
    if (typeof sessionId !== 'string') return { ok: false, reason: 'notFound' };
    const target = await core.request('sessions.deleteTarget', { id: sessionId }).catch(() => null);
    if (!target) return { ok: false, reason: 'notFound' };
    if (!target.ok) return target;
    try {
      for (const p of target.paths) await shell.trashItem(p);
    } catch (err) {
      log(`세션 삭제 실패: ${(err as Error).message}`);
      return { ok: false, reason: 'trashFailed' };
    } finally {
      await core.request('sessions.refresh', {}).catch(() => undefined);
    }
    log('세션을 휴지통으로 옮김');
    return { ok: true };
  });

  // 알림 (F5-3). 문구와 표시 여부는 렌더러가 정한다. 알림을 누르면 창을 앞으로 가져오고 그 탭을 연다
  // 표시 중인 알림을 잡아 두지 않으면 가비지 컬렉션 뒤 클릭 이벤트가 오지 않는다
  const shown = new Set<Notification>();
  ipcMain.on('notify:show', (_e, n: unknown) => {
    const { title, body, silent, terminalId } = (n ?? {}) as { title?: unknown; body?: unknown; silent?: unknown; terminalId?: unknown };
    if (typeof title !== 'string' || typeof body !== 'string' || !Notification.isSupported()) return;
    const note = new Notification({ title: title.slice(0, 200), body: body.slice(0, 500), silent: silent === true });
    shown.add(note);
    note.on('click', () => {
      if (w.isMinimized()) w.restore();
      w.show();
      w.focus();
      if (typeof terminalId === 'number') w.webContents.send('notify:clicked', terminalId);
    });
    note.on('close', () => shown.delete(note));
    note.show();
    log(`알림 표시 (탭 ${typeof terminalId === 'number' ? terminalId : '-'})`); // 문구(세션 제목)는 기록하지 않는다
    setTimeout(() => shown.delete(note), 10 * 60_000);
  });
  ipcMain.handle('notify:supported', () => Notification.isSupported());

  // 절전 방지 (F6-2, 미결 16 결정: 화면 꺼짐까지 막는다). 켤지 여부는 렌더러가 모드와 작업 상태로 정한다
  let blocker: number | undefined;
  ipcMain.on('power:keep-awake', (_e, on: unknown) => {
    if (on === true && blocker === undefined) {
      blocker = powerSaveBlocker.start('prevent-display-sleep');
      log('절전 방지 시작');
    } else if (on !== true && blocker !== undefined) {
      powerSaveBlocker.stop(blocker);
      blocker = undefined;
      log('절전 방지 해제');
    }
  });
  // 앱을 종료하면 해제한다 (F6-2-2). 프로세스가 끝나면 OS도 해제하지만 명시적으로 푼다
  app.on('will-quit', () => {
    if (blocker !== undefined) powerSaveBlocker.stop(blocker);
  });

  void refreshLang();

  if (process.env.ELECTRON_RENDERER_URL) await w.loadURL(process.env.ELECTRON_RENDERER_URL);
  else await w.loadFile(path.join(__dirname, '../renderer/index.html'));

  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => {
    updater.stop();
    core.stop();
  });
}
