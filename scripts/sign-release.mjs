// 업데이트 설치 파일 서명 (planning/08-auto-update.md 8장)
//   키 만들기: node scripts/sign-release.mjs keygen <개인키를 저장할 경로>
//   서명하기 : CATHERDER_SIGNING_KEY=<개인키 경로> node scripts/sign-release.mjs sign <설치 파일> [버전]
//             버전을 생략하면 package.json의 버전을 쓴다(릴리스는 생략한다. 시험 빌드처럼 다른 버전을 서명할 때만 지정)
// 서명 대상 문장은 src/main/update-verify.ts의 signedMessage와 같아야 한다(tests/update-verify.test.ts가 확인).
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const [cmd, target, versionArg] = process.argv.slice(2);

const die = (msg) => {
  console.error(msg);
  process.exit(1);
};

if (cmd === 'keygen') {
  if (!target) die('사용법: node scripts/sign-release.mjs keygen <개인키를 저장할 경로>');
  if (fs.existsSync(target)) die(`이미 있는 파일입니다. 덮어쓰지 않습니다: ${target}`);
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  fs.writeFileSync(target, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  console.log(`개인키를 저장했습니다: ${target}`);
  console.log('저장소 밖에 보관하세요. 잃어버리면 이미 배포된 앱은 새 키로 서명된 업데이트를 받을 수 없습니다.\n');
  console.log('아래 공개 키를 src/main/update-key.ts의 UPDATE_PUBLIC_KEY_PEM에 붙여 넣으세요:\n');
  console.log(publicKey.export({ type: 'spki', format: 'pem' }));
} else if (cmd === 'sign') {
  if (!target) die('사용법: CATHERDER_SIGNING_KEY=<개인키 경로> node scripts/sign-release.mjs sign <설치 파일> [버전]');
  const keyFile = process.env.CATHERDER_SIGNING_KEY;
  if (!keyFile) die('환경 변수 CATHERDER_SIGNING_KEY에 개인키 경로를 지정하세요.');
  const version = versionArg ?? JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '..', 'package.json'), 'utf8')).version;
  const fileName = path.basename(target);
  if (!fileName.includes(version)) die(`설치 파일 이름에 버전(${version})이 없습니다: ${fileName}. package.json 버전과 맞는 파일인지 확인하세요.`);
  const digest = createHash('sha512').update(fs.readFileSync(target)).digest('hex');
  const message = Buffer.from(`catherder-update-v1\n${version}\n${fileName}\n${digest}\n`, 'utf8');
  const privateKey = createPrivateKey(fs.readFileSync(keyFile));
  const signature = sign(null, message, privateKey).toString('base64');
  // 개인키로 만든 공개 키가 앱에 들어 있는 것과 같은지 눈으로 확인할 수 있게 지문을 출력한다
  const fingerprint = createHash('sha256').update(createPublicKey(privateKey).export({ type: 'spki', format: 'der' })).digest('hex').slice(0, 16);
  fs.writeFileSync(`${target}.sig`, signature);
  console.log(`서명 파일을 만들었습니다: ${target}.sig (버전 ${version}, 공개 키 지문 ${fingerprint})`);
} else {
  die('사용법:\n  node scripts/sign-release.mjs keygen <개인키를 저장할 경로>\n  CATHERDER_SIGNING_KEY=<개인키 경로> node scripts/sign-release.mjs sign <설치 파일>');
}
