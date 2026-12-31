import { useEffect } from 'react';
import { closeDialog, closeSettings, closeTab, cycleTab, newTerminal, openSettings, requestQuit, splitTab } from './actions';
import { DialogHost, Toast } from './components/Overlays';
import { PackagePanel } from './components/PackagePanel';
import { SessionPanel } from './components/SessionPanel';
import { SettingsDialog } from './components/SettingsDialog';
import { Splitter } from './components/Splitter';
import { StatusBar } from './components/StatusBar';
import { TerminalArea } from './components/TerminalArea';
import { TitleBar } from './components/TitleBar';
import { IconSprite } from './icons';
import { getState, useStore } from './store';
import { isAppShortcut } from './terminals';

/**
 * 앱 단축키 (미결 22). Windows는 Ctrl, macOS는 Cmd(탭 전환은 둘 다 Ctrl+Tab).
 * 캡처 단계에서 받는다: 터미널(xterm)이 포커스를 가진 채 오버레이가 열려도 Esc가 셸로 가지 않게 한다.
 */
function onKeyDown(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    const s = getState();
    if (!s.dialog && !s.settingsOpen) return;
    e.preventDefault();
    e.stopPropagation();
    if (s.dialog) closeDialog(null);
    else closeSettings();
    return;
  }
  if (!isAppShortcut(e)) return;
  e.preventDefault();
  if (e.code === 'KeyT') void newTerminal();
  else if (e.code === 'KeyW') {
    const id = getState().activeTab;
    if (id !== undefined) void closeTab(id);
  } else if (e.code === 'KeyE') void splitTab('row');
  else if (e.code === 'KeyO') void splitTab('column');
  else if (e.code === 'Tab') cycleTab(e.shiftKey ? -1 : 1);
  else if (e.code === 'Comma') openSettings();
}

export function App() {
  const leftHidden = useStore((s) => s.leftHidden);
  const rightHidden = useStore((s) => s.rightHidden);
  const leftWidth = useStore((s) => s.settings?.layout.leftWidth ?? 0);
  const rightWidth = useStore((s) => s.settings?.layout.rightWidth ?? 0);
  // 저장한 패널 폭(0이면 CSS 기본 폭)
  const widths = { ...(leftWidth ? { '--lw': `${leftWidth}px` } : {}), ...(rightWidth ? { '--rw': `${rightWidth}px` } : {}) } as React.CSSProperties;

  useEffect(() => {
    window.addEventListener('keydown', onKeyDown, true);
    const offClose = window.catherder.onCloseRequested(() => void requestQuit());
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      offClose();
    };
  }, []);

  return (
    <>
      <IconSprite />
      <TitleBar />
      <div className={`app ${leftHidden ? 'hide-left' : ''} ${rightHidden ? 'hide-right' : ''}`} id="app" style={widths}>
        {!leftHidden && <PackagePanel />}
        {!leftHidden && <Splitter side="left" otherHidden={rightHidden} />}
        <TerminalArea />
        {!rightHidden && <Splitter side="right" otherHidden={leftHidden} />}
        {!rightHidden && <SessionPanel />}
      </div>
      <StatusBar />
      <SettingsDialog />
      <DialogHost />
      <Toast />
    </>
  );
}
