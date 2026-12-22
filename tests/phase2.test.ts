// 2차 기능 단위 테스트: 상태 판정(알림), 설정 저장·검증, 화면 문구
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { toLiveStatus } from '../src/core/agents/claude/adapter';
import { attentionKind } from '../src/core/attention';
import { ConfigStore } from '../src/core/config-store';
import { normalizeWinPath } from '../src/core/platform/win32';
import { METHOD_SCHEMAS } from '../src/core/rpc/validate';
import { DICTS } from '../src/renderer/src/i18n';

describe('Claude 상태 기록 해석', () => {
  it.each([
    ['busy', 'busy'],
    ['idle', 'idle'],
    ['waiting', 'waiting'],
    ['someday-new', 'idle'],
    [undefined, 'idle'],
  ])('%s → %s', (input, out) => expect(toLiveStatus(input)).toBe(out));
});

describe('알림 대상 판정 (F5-3)', () => {
  it('작업 중 → 대기는 작업 완료', () => expect(attentionKind('busy', 'idle')).toBe('done'));
  it('어느 상태에서든 입력/선택 필요가 되면 입력 필요', () => {
    expect(attentionKind('busy', 'waiting')).toBe('input');
    expect(attentionKind('idle', 'waiting')).toBe('input');
  });
  it('처음 본 세션, 같은 상태, 입력 필요 → 대기/작업 중은 알리지 않는다', () => {
    expect(attentionKind(undefined, 'waiting')).toBeUndefined();
    expect(attentionKind(undefined, 'idle')).toBeUndefined();
    expect(attentionKind('waiting', 'waiting')).toBeUndefined();
    expect(attentionKind('waiting', 'idle')).toBeUndefined();
    expect(attentionKind('waiting', 'busy')).toBeUndefined();
    expect(attentionKind('idle', 'busy')).toBeUndefined();
  });
});

describe('2차 설정 저장', () => {
  const store = () => new ConfigStore(fs.mkdtempSync(path.join(os.tmpdir(), 'ch-cfg2-')), normalizeWinPath);

  it('기본값: 절전 방지는 에이전트, 알림 켜짐, 줌 100%, 기본 패널 폭', () => {
    expect(store().settings).toMatchObject({
      sleep: 'agent',
      zoom: 100,
      notifications: { enabled: true, done: true, input: true, sound: 'system' },
      layout: { leftWidth: 0, rightWidth: 0, leftHidden: false, rightHidden: false, splitRatio: 0 },
    });
  });

  it('줌은 80~150 범위의 10 단위로 맞추고, 잘못된 값은 무시한다', () => {
    const s = store();
    expect(s.updateSettings({ zoom: 300 }).zoom).toBe(150);
    expect(s.updateSettings({ zoom: 10 }).zoom).toBe(80);
    expect(s.updateSettings({ zoom: 114 }).zoom).toBe(110);
    expect(s.updateSettings({ zoom: Number.NaN }).zoom).toBe(110);
  });

  it('부분 갱신은 다른 값을 유지하고, 다시 열어도 남는다', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-cfg2-'));
    const s = new ConfigStore(dir, normalizeWinPath);
    s.updateSettings({ notifications: { done: false }, layout: { leftWidth: 320.4, rightHidden: true }, sleep: 'off', language: 'en' });
    s.updateSettings({ notifications: { sound: 'mute' }, sleep: 'never' as never, language: 'fr' as never });
    const again = new ConfigStore(dir, normalizeWinPath).settings;
    expect(again).toMatchObject({
      notifications: { enabled: true, done: false, input: true, sound: 'mute' },
      layout: { leftWidth: 320, rightWidth: 0, leftHidden: false, rightHidden: true, splitRatio: 0 },
      sleep: 'off',
      language: 'en',
    });
  });

  it('예전(1차) 설정 파일을 읽으면 새 항목은 기본값으로 채운다', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-cfg2-'));
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ version: 1, packages: [], settings: { theme: 'light' } }));
    expect(new ConfigStore(dir, normalizeWinPath).settings).toMatchObject({ theme: 'light', sleep: 'agent', zoom: 100 });
  });
});

describe('설정 요청 검증', () => {
  const check = (patch: unknown) => () => METHOD_SCHEMAS['settings.set']({ patch }, 'params');
  it('올바른 2차 설정은 통과한다', () => {
    expect(check({ zoom: 120, sleep: 'on', language: 'en', notifications: { sound: 'mute' }, layout: { leftWidth: 300 } })).not.toThrow();
  });
  it.each([
    [{ zoom: 200 }],
    [{ zoom: 95.5 }],
    [{ sleep: 'always' }],
    [{ language: 'fr' }],
    [{ notifications: { sound: 'loud' } }],
    [{ layout: { leftWidth: -1 } }],
    [{ layout: { leftHidden: 'yes' } }],
  ])('잘못된 값 거부: %j', (patch) => expect(check(patch)).toThrow());
  it('세션 삭제 대상 요청은 세션 ID 문자열만 받는다', () => {
    expect(() => METHOD_SCHEMAS['sessions.deleteTarget']({ id: 'x' }, 'params')).not.toThrow();
    expect(() => METHOD_SCHEMAS['sessions.deleteTarget']({ id: 1 }, 'params')).toThrow();
  });
});

describe('화면 문구 (F5-4)', () => {
  const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  it('한국어와 영어의 키가 같고, 각 문구의 치환 자리도 같다', () => {
    expect(Object.keys(DICTS.en).sort()).toEqual(Object.keys(DICTS.ko).sort());
    for (const k of Object.keys(DICTS.ko) as (keyof typeof DICTS.ko)[]) {
      expect(vars(DICTS.en[k]), k).toEqual(vars(DICTS.ko[k]));
      expect(DICTS.en[k].trim(), k).not.toBe('');
    }
  });
});
