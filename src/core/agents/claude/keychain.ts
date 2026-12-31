import { execFile } from 'node:child_process';

/**
 * macOS의 Claude Code가 로그인 정보를 두는 키체인 항목을 읽는다. 읽기만 하고 쓰지 않는다.
 * 항목이 없거나 접근을 거부했거나 시간이 지나면 undefined.
 */
export function readKeychainSecret(service: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile('/usr/bin/security', ['find-generic-password', '-s', service, '-w'], { timeout: 10_000 }, (err, stdout) => {
      resolve(err ? undefined : stdout.trim() || undefined);
    });
  });
}
