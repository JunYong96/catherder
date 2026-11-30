import fs from 'node:fs';
import path from 'node:path';

/** PATH(Windows는 PATHEXT 포함)에서 실행 파일을 찾는다 */
export function searchPath(name: string, env: NodeJS.ProcessEnv, isWin: boolean): string | undefined {
  const pathVar = (isWin ? env.Path ?? env.PATH : env.PATH) ?? '';
  const dirs = pathVar.split(isWin ? ';' : ':').filter(Boolean);
  const exts = isWin ? (env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean) : [''];
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, name + ext.toLowerCase());
      try {
        if (fs.statSync(candidate).isFile()) return candidate;
      } catch {
        // 없으면 다음 후보
      }
    }
  }
  return undefined;
}
