/**
 * 업데이트 서명 검증용 공개 키(Ed25519, PEM). 비어 있으면 업데이트 기능이 꺼진다.
 * 만드는 법: `node scripts/sign-release.mjs keygen <개인키 저장 경로>` 로 키를 만들고, 출력된 공개 키를 아래에 붙여 넣는다.
 * 개인키는 저장소 밖에 보관한다. 잃어버리면 이미 배포된 앱은 새 키로 서명된 업데이트를 받을 수 없다.
 */
export const UPDATE_PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAAWreQSy3pzzWAxUiMTpG+/N6VcOEUgfiB16eEZ8COck=
-----END PUBLIC KEY-----`;
