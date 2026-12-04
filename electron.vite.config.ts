import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';

// main 번들에는 Electron Main(index)과 Core(core) 두 진입점을 함께 만든다.
// Core는 utilityProcess로 따로 실행되며 electron을 import하지 않는다(scripts/check-boundary.mjs로 검사).
export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    // 업데이트 확인을 시험하는 빌드 전용: CATHERDER_UPDATE_TEST_FEED를 주고 빌드하면 그 주소로 확인한다.
    // 배포 빌드에서는 빈 문자열이다(scripts/check-update-key.mjs가 환경 변수가 설정된 채 배포 빌드를 하지 않도록 막는다)
    define: { __UPDATE_TEST_FEED__: JSON.stringify(process.env.CATHERDER_UPDATE_TEST_FEED ?? '') },
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
          core: resolve(__dirname, 'src/core/index.ts'),
        },
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: { input: { index: resolve(__dirname, 'src/preload/index.ts') } },
    },
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    plugins: [react()],
    // 설정 화면의 버전 표시용
    define: { __APP_VERSION__: JSON.stringify(JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf8')).version) },
    build: {
      rollupOptions: { input: { index: resolve(__dirname, 'src/renderer/index.html') } },
    },
  },
});
