// 설치 파일을 만들기 전에 업데이트 설정을 확인한다.
// 1) 서명 공개 키가 비어 있으면 업데이트 기능이 꺼진 채로 배포되고, 그 버전을 받은 사용자는 앞으로도 앱 안에서 업데이트할 수 없다.
// 2) 시험용 주소(CATHERDER_UPDATE_TEST_FEED)가 설정된 채로 배포 빌드를 하면 앱이 GitHub 대신 그 주소를 본다.
import fs from 'node:fs';
import path from 'node:path';

const file = path.resolve(import.meta.dirname, '..', 'src', 'main', 'update-key.ts');
const m = /UPDATE_PUBLIC_KEY_PEM\s*=\s*([`'"])([\s\S]*?)\1/.exec(fs.readFileSync(file, 'utf8'));
if (!m || !m[2].includes('BEGIN PUBLIC KEY')) {
  console.error('업데이트 서명 공개 키가 비어 있습니다. src/main/update-key.ts를 확인하세요.');
  console.error('키 만들기: node scripts/sign-release.mjs keygen <개인키를 저장할 경로>');
  process.exit(1);
}
if (process.env.CATHERDER_UPDATE_TEST_FEED) {
  console.error('환경 변수 CATHERDER_UPDATE_TEST_FEED가 설정되어 있습니다. 배포 빌드에서는 지우세요(시험 빌드 전용).');
  process.exit(1);
}
console.log('업데이트 설정 확인 통과');
