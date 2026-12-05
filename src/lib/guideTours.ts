/**
 * 웰디 사용법 안내의 화면별 단계 (박사 승인 2026-12-05). 말은 i18n 의 key (8개 언어).
 * spot: 짚을 칸 이름 (<Spot id>), 없으면 말풍선만 가운데.
 * slot: [몇 번째, 모두 몇 칸] — 탭 띠처럼 한 칸을 나눠 짚을 때.
 * until: "직접 눌러 보세요" 단계 — 이 주소로 가면 끝까지 본 것으로 하고 다음 화면 안내로 이어진다.
 * wake: [헤이 웰디 켜기] 단추를 함께 보여 줌. keyNoWake: "헤이 웰디"를 못 쓰는 곳(웹·아이폰)에서 대신 할 말.
 * 새 기능이 생기면 ver 를 올리고 새 단계에 since: 새 ver → 이미 본 사람에게는 새 단계만 "새로 생겼어요!"로 나온다.
 */
import type { Role } from "@/lib/api";

export type GuideStep = {
  key: string;
  keyNoWake?: string;
  spot?: string;
  slot?: [number, number];
  until?: string;
  wake?: boolean;
  /** 이 단계가 생긴 안내 판 번호 (없으면 1). 판을 올리면 예전에 본 사람에게는 since 가 더 큰 단계만 "새로 생겼어요!"로 */
  since?: number;
  /** [예시 사진으로 해 보기] 단추 (사진 분석 안내) */
  sample?: boolean;
};
/** auto: false 면 저절로 시작하지 않음 (화면 위 ? 단추·설정에서만). 웰디 대화처럼 화면이 먼저 말하는 곳 */
export type Tour = { id: string; ver: number; roles: Role[]; titleKey: string; route: string; steps: GuideStep[]; auto?: boolean };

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
    ver: 2,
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
      { key: "gd_st_popular", spot: "theory.popular", since: 2 },
      { key: "gd_st_units", spot: "theory.units" },
    ],
  },
  {
    id: "student.upload",
    ver: 2,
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
      { key: "gd_su_sample", sample: true, since: 2 },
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
  // ---- 교육생 나머지 화면 (박사 승인 2026-12-05) ----
  {
    id: "student.result",
    ver: 1,
    roles: ["student"],
    titleKey: "gd_t_result",
    route: "/result/sample",
    steps: [
      { key: "gd_sres_hello" },
      { key: "gd_sres_score", spot: "result.score" },
      { key: "gd_sres_tabs", spot: "result.tabs" },
      { key: "gd_sres_chart", spot: "result.chart" },
      { key: "gd_sres_metrics", spot: "result.metrics" },
      { key: "gd_sres_legend", spot: "result.legend" },
      { key: "gd_sres_social", spot: "result.social" },
      { key: "gd_sres_end" },
    ],
  },
  {
    id: "student.daily",
    ver: 1,
    roles: ["student"],
    titleKey: "dq_title",
    route: "/daily",
    steps: [
      { key: "gd_sd_hello" },
      { key: "gd_sd_dots", spot: "daily.dots" },
      { key: "gd_sd_legend", spot: "daily.legend" },
      { key: "gd_sd_card", spot: "daily.card" },
      { key: "gd_sd_history", spot: "daily.history" },
    ],
  },
  {
    id: "student.tutor",
    ver: 1,
    roles: ["student"],
    titleKey: "buddy_name",
    route: "/tutor",
    auto: false,
    steps: [
      { key: "gd_stu_hello" },
      { key: "gd_stu_buddy", spot: "tutor.buddy" },
      { key: "gd_stu_examples", spot: "tutor.examples" },
      { key: "gd_stu_faq", spot: "tutor.faq" },
      { key: "gd_stu_input", spot: "tutor.input" },
      { key: "gd_stu_toggles", spot: "tutor.toggles" },
      { key: "gd_stu_voice" },
    ],
  },
  {
    id: "student.inbox",
    ver: 1,
    roles: ["student"],
    titleKey: "gd_t_inbox",
    route: "/inbox",
    steps: [
      { key: "gd_sib_hello" },
      { key: "gd_sib_all", spot: "inbox.all" },
      { key: "gd_sib_end" },
    ],
  },
  {
    id: "student.notifications",
    ver: 1,
    roles: ["student"],
    titleKey: "noti_title",
    route: "/notifications",
    steps: [{ key: "gd_snt_hello" }],
  },
  {
    id: "student.popular",
    ver: 1,
    roles: ["student"],
    titleKey: "pq_title",
    route: "/popular-questions",
    steps: [
      { key: "gd_spq_hello" },
      { key: "gd_spq_tabs", spot: "pq.tabs" },
      { key: "gd_spq_list", spot: "pq.list" },
    ],
  },
  {
    id: "student.summaries",
    ver: 1,
    roles: ["student"],
    titleKey: "lsum_title",
    route: "/lesson-summaries",
    steps: [{ key: "gd_ssm_hello" }],
  },
  {
    id: "student.summary",
    ver: 1,
    roles: ["student"],
    titleKey: "gd_t_summary",
    route: "/lesson-summaries",
    steps: [
      { key: "gd_ssu_body", spot: "lsum.body" },
      { key: "gd_ssu_quiz", spot: "lsum.quiz" },
      { key: "gd_ssu_lang" },
    ],
  },
  {
    id: "student.caption",
    ver: 1,
    roles: ["student"],
    titleKey: "cc_title",
    route: "/class-caption",
    steps: [
      { key: "gd_scc_hello" },
      { key: "gd_scc_bar", spot: "cc.bar" },
      { key: "gd_scc_opts", spot: "cc.opts" },
      { key: "gd_scc_box", spot: "cc.box" },
      { key: "gd_scc_mark", spot: "cc.mark" },
    ],
  },
  {
    id: "student.studyBoard",
    ver: 1,
    roles: ["student"],
    titleKey: "sb_title",
    route: "/study-board",
    steps: [
      { key: "gd_ssb_hello" },
      { key: "gd_ssb_filters", spot: "sb.filters" },
      { key: "gd_ssb_me", spot: "sb.me" },
      { key: "gd_ssb_tabs", spot: "sb.tabs" },
    ],
  },
  {
    id: "student.book",
    ver: 1,
    roles: ["student"],
    titleKey: "gd_t_book",
    route: "/student/theory",
    steps: [
      { key: "gd_sbk_hello" },
      { key: "gd_sbk_page", spot: "book.page" },
      { key: "gd_sbk_bar", spot: "book.bar" },
      { key: "gd_sbk_top" },
    ],
  },
  {
    id: "student.myAssess",
    ver: 1,
    roles: ["student"],
    titleKey: "gd_t_myAssess",
    route: "/my-assess",
    steps: [{ key: "gd_sma_hello" }],
  },
  {
    id: "student.settings",
    ver: 1,
    roles: ["student"],
    titleKey: "settings_title",
    route: "/settings",
    steps: [
      { key: "gd_sst_hello" },
      { key: "gd_sst_profile", spot: "set.profile" },
      { key: "gd_sst_big", spot: "set.big" },
      { key: "gd_sst_wake", spot: "set.wake" },
      { key: "gd_sst_guide", spot: "set.guide" },
      { key: "gd_sst_lang", spot: "set.lang" },
      { key: "gd_sst_update", spot: "set.update" },
    ],
  },
];
