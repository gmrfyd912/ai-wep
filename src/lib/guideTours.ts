/**
 * 웰디 사용법 안내의 화면별 단계 (박사 승인 2026-12-05). 말은 i18n 의 key (8개 언어).
 * spot: 짚을 칸 이름 (<Spot id>), 없으면 말풍선만 가운데.
 * slot: [몇 번째, 모두 몇 칸] — 탭 띠처럼 한 칸을 나눠 짚을 때.
 * until: "직접 눌러 보세요" 단계 — 이 주소로 가면 끝까지 본 것으로 하고 다음 화면 안내로 이어진다.
 * wake: [헤이 웰디 켜기] 단추를 함께 보여 줌. keyNoWake: "헤이 웰디"를 못 쓰는 곳(웹·아이폰)에서 대신 할 말.
 * 안내 내용이 크게 바뀌면 ver 를 올린다 → 이미 본 사람에게도 다시 나온다.
 */
import type { Role } from "@/lib/api";

export type GuideStep = { key: string; keyNoWake?: string; spot?: string; slot?: [number, number]; until?: string; wake?: boolean };
export type Tour = { id: string; ver: number; roles: Role[]; titleKey: string; route: string; steps: GuideStep[] };

export const TOURS: Tour[] = [
  {
    id: "student.home",
    ver: 1,
    roles: ["student"],
    titleKey: "tab_home",
    route: "/student",
    steps: [
      { key: "gd_sh_hello" },
      { key: "gd_sh_inbox", spot: "home.inbox" },
      { key: "gd_sh_eval", spot: "home.eval" },
      { key: "gd_sh_today", spot: "home.today" },
      { key: "gd_sh_practice", spot: "home.practice" },
      { key: "gd_sh_study", spot: "home.study" },
      { key: "gd_sh_top", spot: "header.tools" },
      { key: "gd_sh_tabHome", spot: "tabbar", slot: [0, 5] },
      { key: "gd_sh_tabTheory", spot: "tabbar", slot: [1, 5] },
      { key: "gd_sh_tabUpload", spot: "tabbar", slot: [2, 5] },
      { key: "gd_sh_tabCommunity", spot: "tabbar", slot: [3, 5] },
      { key: "gd_sh_tabRecords", spot: "tabbar", slot: [4, 5] },
      { key: "gd_sh_weldy", keyNoWake: "gd_sh_weldyTap", spot: "weldy", wake: true },
      { key: "gd_sh_try", spot: "tabbar", slot: [2, 5], until: "/student/upload" },
    ],
  },
  {
    id: "student.theory",
    ver: 1,
    roles: ["student"],
    titleKey: "tab_theory",
    route: "/student/theory",
    steps: [
      { key: "gd_st_hello" },
      { key: "gd_st_buddy", spot: "theory.buddy" },
      { key: "gd_st_daily", spot: "theory.daily" },
      { key: "gd_st_book", spot: "theory.book" },
      { key: "gd_st_cards", spot: "theory.cards" },
      { key: "gd_st_summary", spot: "theory.summary" },
      { key: "gd_st_captions", spot: "theory.captions" },
      { key: "gd_st_units", spot: "theory.units" },
    ],
  },
  {
    id: "student.upload",
    ver: 1,
    roles: ["student"],
    titleKey: "tab_upload",
    route: "/student/upload",
    steps: [
      { key: "gd_su_hello" },
      { key: "gd_su_eval", spot: "upload.eval" },
      { key: "gd_su_shot", spot: "upload.shot" },
      { key: "gd_su_photo", spot: "upload.photo" },
      { key: "gd_su_info", spot: "upload.info" },
      { key: "gd_su_go", spot: "upload.go" },
      { key: "gd_su_end" },
    ],
  },
  {
    id: "student.community",
    ver: 1,
    roles: ["student"],
    titleKey: "tab_community",
    route: "/student/community",
    steps: [
      { key: "gd_sc_hello" },
      { key: "gd_sc_seg", spot: "community.seg" },
      { key: "gd_sc_filter", spot: "gallery.filter" },
      { key: "gd_sc_card", spot: "gallery.card" },
      { key: "gd_sc_end" },
    ],
  },
  {
    id: "student.records",
    ver: 1,
    roles: ["student"],
    titleKey: "tab_records",
    route: "/student/records",
    steps: [
      { key: "gd_sr_hello" },
      { key: "gd_sr_empty", spot: "records.empty" },
      { key: "gd_sr_trend", spot: "records.trend" },
      { key: "gd_sr_legend", spot: "records.legend" },
      { key: "gd_sr_list", spot: "records.list" },
    ],
  },
];
