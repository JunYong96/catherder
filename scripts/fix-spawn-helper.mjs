// node-pty 1.1.0의 macOS 사전 빌드 spawn-helper는 실행 권한 없이 배포되어, 그대로면 터미널이 posix_spawnp failed로 열리지 않는다.
// npm install 뒤에 권한을 준다(패키징할 때도 이 권한이 그대로 복사된다). Windows에서는 할 일이 없다.
import fs from 'node:fs';
import path from 'node:path';

if (process.platform !== 'win32') {
  const prebuilds = path.resolve(import.meta.dirname, '..', 'node_modules', 'node-pty', 'prebuilds');
  for (const arch of ['darwin-arm64', 'darwin-x64']) {
    const helper = path.join(prebuilds, arch, 'spawn-helper');
    if (fs.existsSync(helper)) fs.chmodSync(helper, 0o755);
  }
}
