// 앱 업데이트: 서명 검증(planning/08-auto-update.md 8장), 서명 스크립트와의 일치, update 설정
import { execFileSync } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConfigStore } from '../src/core/config-store';
import { normalizeWinPath } from '../src/core/platform/win32';
import { METHOD_SCHEMAS } from '../src/core/rpc/validate';
import { sha512OfFile, signedMessage, verifyUpdateSignature } from '../src/main/update-verify';

const root = path.resolve(__dirname, '..');
const pkgVersion: string = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;

const pem = (k: ReturnType<typeof generateKeyPairSync>) => ({
  priv: k.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
  pub: k.publicKey.export({ type: 'spki', format: 'pem' }) as string,
});

let dir: string;
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-upd-'));
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

/** 설치 파일 흉내 파일과, 그 파일에 대한 정상 서명을 만든다 */
function make(version: string, fileName: string, content = 'installer-bytes') {
  const keys = pem(generateKeyPairSync('ed25519'));
  const file = path.join(dir, `${version}-${fileName}`);
  fs.writeFileSync(file, content);
  const digest = createHash('sha512').update(content).digest('hex');
  const signature = sign(null, signedMessage(version, fileName, digest), keys.priv as never).toString('base64');
  return { keys, file, signature };
}

describe('업데이트 서명 검증', () => {
  it('정상 서명은 통과한다', async () => {
    const m = make('1.2.0', 'CatHerder-Setup-1.2.0.exe');
    expect(await verifyUpdateSignature({ filePath: m.file, version: '1.2.0', fileName: 'CatHerder-Setup-1.2.0.exe', signatureBase64: m.signature, publicKeyPem: m.keys.pub })).toBe(true);
  });
  it('파일이 한 바이트라도 바뀌면 거부한다', async () => {
    const m = make('1.2.0', 'CatHerder-Setup-1.2.0.exe');
    fs.appendFileSync(m.file, '\0');
    expect(await verifyUpdateSignature({ filePath: m.file, version: '1.2.0', fileName: 'CatHerder-Setup-1.2.0.exe', signatureBase64: m.signature, publicKeyPem: m.keys.pub })).toBe(false);
  });
  it('다른 키로 만든 서명은 거부한다', async () => {
    const m = make('1.2.0', 'CatHerder-Setup-1.2.0.exe');
    const other = pem(generateKeyPairSync('ed25519'));
    expect(await verifyUpdateSignature({ filePath: m.file, version: '1.2.0', fileName: 'CatHerder-Setup-1.2.0.exe', signatureBase64: m.signature, publicKeyPem: other.pub })).toBe(false);
  });
  it('오래된 정상 설치 파일을 새 버전으로 바꿔치기하면 거부한다(버전·파일 이름이 서명에 묶여 있음)', async () => {
    const m = make('1.1.0', 'CatHerder-Setup-1.1.0.exe');
    const input = { filePath: m.file, signatureBase64: m.signature, publicKeyPem: m.keys.pub };
    expect(await verifyUpdateSignature({ ...input, version: '1.1.0', fileName: 'CatHerder-Setup-1.1.0.exe' })).toBe(true);
    expect(await verifyUpdateSignature({ ...input, version: '1.2.0', fileName: 'CatHerder-Setup-1.1.0.exe' })).toBe(false);
    expect(await verifyUpdateSignature({ ...input, version: '1.1.0', fileName: 'CatHerder-Setup-1.2.0.exe' })).toBe(false);
  });
  it('서명·키·파일이 잘못된 형식이면 예외 없이 거부한다', async () => {
    const m = make('1.2.0', 'CatHerder-Setup-1.2.0.exe');
    const base = { filePath: m.file, version: '1.2.0', fileName: 'CatHerder-Setup-1.2.0.exe', signatureBase64: m.signature, publicKeyPem: m.keys.pub };
    expect(await verifyUpdateSignature({ ...base, signatureBase64: '' })).toBe(false);
    expect(await verifyUpdateSignature({ ...base, signatureBase64: 'AAAA' })).toBe(false);
    expect(await verifyUpdateSignature({ ...base, publicKeyPem: '' })).toBe(false);
    expect(await verifyUpdateSignature({ ...base, filePath: path.join(dir, 'no-such-file') })).toBe(false);
  });
  it('서명 파일 끝의 공백·줄바꿈은 무시한다', async () => {
    const m = make('1.2.0', 'CatHerder-Setup-1.2.0.exe');
    expect(await verifyUpdateSignature({ filePath: m.file, version: '1.2.0', fileName: 'CatHerder-Setup-1.2.0.exe', signatureBase64: `${m.signature}\r\n`, publicKeyPem: m.keys.pub })).toBe(true);
  });
  it('스트림 해시가 한 번에 계산한 값과 같다', async () => {
    const m = make('1.2.0', 'x.exe', 'a'.repeat(300_000));
    expect(await sha512OfFile(m.file)).toBe(createHash('sha512').update('a'.repeat(300_000)).digest('hex'));
  });
});

describe('서명 스크립트(scripts/sign-release.mjs)', () => {
  const script = path.join(root, 'scripts', 'sign-release.mjs');
  const run = (args: string[], env: Record<string, string> = {}) =>
    execFileSync(process.execPath, [script, ...args], { env: { ...process.env, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

  it('keygen으로 만든 키와 sign으로 만든 서명을 앱의 검증 코드가 통과시킨다', async () => {
    const keyFile = path.join(dir, 'signing.pem');
    const out = run(['keygen', keyFile]);
    const publicKeyPem = /-----BEGIN PUBLIC KEY-----[\s\S]*?-----END PUBLIC KEY-----/.exec(out)![0] + '\n';
    const fileName = `CatHerder-Setup-${pkgVersion}.exe`;
    const installer = path.join(dir, 'script-case', fileName);
    fs.mkdirSync(path.dirname(installer), { recursive: true });
    fs.writeFileSync(installer, 'real-installer');
    run(['sign', installer], { CATHERDER_SIGNING_KEY: keyFile });
    const signatureBase64 = fs.readFileSync(`${installer}.sig`, 'utf8');
    expect(await verifyUpdateSignature({ filePath: installer, version: pkgVersion, fileName, signatureBase64, publicKeyPem })).toBe(true);
    // 파일을 바꾸면 같은 서명이 통하지 않는다
    fs.appendFileSync(installer, 'x');
    expect(await verifyUpdateSignature({ filePath: installer, version: pkgVersion, fileName, signatureBase64, publicKeyPem })).toBe(false);
  });
  it('keygen은 이미 있는 파일을 덮어쓰지 않는다', () => {
    const keyFile = path.join(dir, 'exists.pem');
    fs.writeFileSync(keyFile, 'keep');
    expect(() => run(['keygen', keyFile])).toThrow();
    expect(fs.readFileSync(keyFile, 'utf8')).toBe('keep');
  });
  it('sign은 개인키 경로가 없거나 설치 파일 이름에 버전이 없으면 실패한다', () => {
    const keyFile = path.join(dir, 'k2.pem');
    run(['keygen', keyFile]);
    const installer = path.join(dir, 'CatHerder-Setup-0.0.0-wrong.exe');
    fs.writeFileSync(installer, 'x');
    expect(() => run(['sign', installer], { CATHERDER_SIGNING_KEY: '' })).toThrow();
    expect(() => run(['sign', installer], { CATHERDER_SIGNING_KEY: keyFile })).toThrow();
  });
});

describe('update 설정', () => {
  it('기본은 자동 확인 켜짐. 끌 수 있고, 잘못된 값은 거부한다', () => {
    const s = new ConfigStore(fs.mkdtempSync(path.join(dir, 'cfg-')), normalizeWinPath);
    expect(s.settings.update).toEqual({ check: true });
    expect(s.updateSettings({ update: { check: false } }).update).toEqual({ check: false });
    const check = (patch: unknown) => () => METHOD_SCHEMAS['settings.set']({ patch }, 'params');
    expect(check({ update: { check: 'no' } })).toThrow();
    expect(check({ update: { check: true } })).not.toThrow();
    expect(check({ update: { url: 'http://x' } })).not.toThrow(); // 알 수 없는 키는 저장되지 않는다
    expect(s.updateSettings({ update: { url: 'http://x' } } as never).update).toEqual({ check: false });
  });
  it('이전 버전이 저장한 설정 파일(update 항목 없음)을 읽으면 기본값을 채운다', () => {
    const d = fs.mkdtempSync(path.join(dir, 'old-'));
    const first = new ConfigStore(d, normalizeWinPath);
    first.updateSettings({ zoom: 120 });
    const file = fs.readdirSync(d).find((f) => f.endsWith('.json'))!;
    const json = JSON.parse(fs.readFileSync(path.join(d, file), 'utf8'));
    delete json.settings.update;
    fs.writeFileSync(path.join(d, file), JSON.stringify(json));
    const reopened = new ConfigStore(d, normalizeWinPath);
    expect(reopened.settings).toMatchObject({ zoom: 120, update: { check: true } });
  });
});
