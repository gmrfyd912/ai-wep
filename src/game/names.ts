/**
 * 땅 전체 공격·땅 방어 배치(박사 승인 2026-12-20, 관리자 스위치)가 켜지면 이름이 바뀌는 방어 시설:
 * 기뢰밭 → 숨은 함정, 대잠 기지 → 경계 초소. 언어 파일 열쇠 뒤에 _land 를 붙인 글을 씀.
 */
const LAND_NAMES = new Set(["mine", "asw"]);

export function landKey(prefix: string, type: string, land: boolean): string {
  return land && LAND_NAMES.has(type) ? `${prefix}${type}_land` : `${prefix}${type}`;
}
