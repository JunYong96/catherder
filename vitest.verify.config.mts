import { defineConfig } from 'vitest/config';

// 이 PC의 실제 세션 파일로 하는 검증. 일반 테스트(npm test)와 분리한다.
export default defineConfig({
  test: {
    include: ['tests/**/*.verify.ts'],
    environment: 'node',
  },
});
