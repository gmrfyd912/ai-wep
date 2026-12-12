import type { Href } from "expo-router";

/**
 * 역할별 메뉴 재정리 (1212-menu1)에서 메뉴 여러 곳이 같이 쓰는 값.
 *
 * SUPPORT_HREF: '문의하기' 화면 주소 (1212-menu2에서 켬).
 * 교사 '더보기', 행정관리자 '소통' 탭의 문의 줄은 문의하기가 켜져 있거나
 * 문의 관리 권한이 있을 때만 보인다 (useFeedbackOn). 교육생은 설정 화면의 문의 줄을 쓴다.
 */
export const SUPPORT_HREF: Href | null = "/feedback";
/**
 * 관리자 '운영' 탭의 '문의 관리' 주소. 관리자는 같은 문의 화면에서 답·상태를 바꾸고,
 * 화면 위 [문의하기 설정]으로 켜기/끄기·서버 오류 화면(/manage/feedback)에 간다.
 */
export const SUPPORT_ADMIN_HREF: Href | null = "/feedback";
