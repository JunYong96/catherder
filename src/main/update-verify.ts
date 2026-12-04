import { createHash, createPublicKey, verify } from 'node:crypto';
import { createReadStream } from 'node:fs';

// 업데이트 설치 파일의 서명 검증 (planning/08-auto-update.md 8장).
// 서명 파일(<설치 파일>.sig)은 scripts/sign-release.mjs가 만든다. 두 곳의 문장 형식이 같아야 하며 tests/update-verify.test.ts가 이를 확인한다.

/**
 * 서명 대상 문장. 파일 해시만 서명하면 오래된 정상 설치 파일을 새 버전 릴리스에 올려도 통과한다.
 * 그래서 버전과 파일 이름을 함께 묶는다.
 */
export function signedMessage(version: string, fileName: string, sha512Hex: string): Buffer {
  return Buffer.from(`catherder-update-v1\n${version}\n${fileName}\n${sha512Hex}\n`, 'utf8');
}

/** 큰 설치 파일을 메모리에 통째로 올리지 않도록 스트림으로 해시한다 */
export function sha512OfFile(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha512');
    createReadStream(filePath)
      .on('error', reject)
      .on('data', (chunk) => hash.update(chunk))
      .on('end', () => resolve(hash.digest('hex')));
  });
}

export interface VerifyInput {
  filePath: string;
  /** 업데이트 정보(latest.yml)가 알린 버전 */
  version: string;
  /** 릴리스에 올라간 설치 파일 이름 */
  fileName: string;
  /** `<설치 파일>.sig`의 내용(Base64) */
  signatureBase64: string;
  /** Ed25519 공개 키(PEM) */
  publicKeyPem: string;
}

/** 서명이 맞으면 true. 읽을 수 없거나 형식이 틀린 경우도 모두 false로 처리한다(통과시키지 않는다) */
export async function verifyUpdateSignature(input: VerifyInput): Promise<boolean> {
  try {
    const signature = Buffer.from(input.signatureBase64.trim(), 'base64');
    if (signature.length !== 64) return false; // Ed25519 서명은 64바이트
    const key = createPublicKey(input.publicKeyPem);
    const digest = await sha512OfFile(input.filePath);
    return verify(null, signedMessage(input.version, input.fileName, digest), key, signature);
  } catch {
    return false;
  }
}
