// 시안 로고(황금색 둥근 사각형 + 고양이 얼굴)로 앱 아이콘을 만든다.
// 출력: build/icon.ico (Windows), build/icon.png 1024px (macOS 빌드 시 electron-builder가 icns로 변환)
import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import pngToIco from 'png-to-ico';

const out = path.resolve(import.meta.dirname, '..', 'build');
fs.mkdirSync(out, { recursive: true });

// 24x24 로고를 둥근 사각형 안에 배치 (design/index.html의 .logo와 같은 비율: 24px 상자, 16px 그림, 모서리 8px)
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
  <rect width="24" height="24" rx="6" fill="#f2b84b"/>
  <g transform="translate(4 4) scale(0.6667)">
    <path d="M4 3l5 3.4h6L20 3v10.5a8 8 0 0 1-16 0z" fill="#2a1f05"/>
    <circle cx="9" cy="12" r="1.4" fill="#f2b84b"/><circle cx="15" cy="12" r="1.4" fill="#f2b84b"/>
  </g>
</svg>`;

const render = (size) => new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng();

fs.writeFileSync(path.join(out, 'icon.png'), render(1024));
const sizes = [16, 24, 32, 48, 64, 128, 256];
fs.writeFileSync(path.join(out, 'icon.ico'), await pngToIco(sizes.map(render)));
console.log('아이콘 생성:', path.join(out, 'icon.ico'), path.join(out, 'icon.png'));
