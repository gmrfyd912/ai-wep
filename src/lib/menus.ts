import type { Href } from "expo-router";

/**
 * 역할별 메뉴 재정리 (1212-menu1)에서 메뉴 여러 곳이 같이 쓰는 값.
 *
 * SUPPORT_HREF: '문의하기' 화면 주소. 문의 화면이 아직 앱에 없으면 null 로 두고,
 * null 이면 메뉴에 문의 줄이 아예 안 보인다 (없는 화면으로 가는 메뉴가 생기지 않게).
 * 문의 화면이 들어오면 여기 한 줄만 "/support" 처럼 바꾸면
 * 교사 '더보기', 행정관리자 '소통', 관리자 '운영' 탭에 문의 줄이 생긴다.
 * (교육생은 설정 화면의 문의 줄을 그대로 쓴다.)
 */
export const SUPPORT_HREF: Href | null = null;
/** 관리자용 문의 관리 화면 주소 (위와 같은 규칙) */
export const SUPPORT_ADMIN_HREF: Href | null = null;
