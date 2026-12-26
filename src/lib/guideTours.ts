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
    ver: 2,
    roles: ["student"],
    titleKey: "tab_home",
    route: "/student",
    steps: [
      { key: "gd_sh_hello" },
      { key: "gd_sh_inbox", spot: "home.inbox" },
      { key: "gd_sh_attend", spot: "home.attend", since: 2 },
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
    ver: 3, // 3: '이론' → '공부', 수업 요약·지난 수업 자막·많이 한 질문이 '수업 모음' 카드 하나로 (1222-menu4)
    roles: ["student"],
    titleKey: "tab_theory",
    route: "/student/theory",
    steps: [
      { key: "gd_st_hello" },
      { key: "gd_hub", spot: "theory.hub", since: 3 },
      { key: "gd_st_buddy", spot: "theory.buddy" },
      { key: "gd_st_daily", spot: "theory.daily" },
      { key: "gd_st_book", spot: "theory.book" },
      { key: "gd_st_cards", spot: "theory.cards" },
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
    ver: 2,
    roles: ["student"],
    titleKey: "tab_records",
    route: "/student/records",
    steps: [
      { key: "gd_sr_hello" },
      { key: "gd_mn_srShort", spot: "records.shortcuts", since: 2 },
      { key: "gd_sr_empty", spot: "records.empty" },
      { key: "gd_sr_trend", spot: "records.trend" },
      { key: "gd_sr_legend", spot: "records.legend" },
      { key: "gd_sr_list", spot: "records.list" },
    ],
  },
  // ---- 교육생 나머지 화면 (박사 승인 2026-12-05) ----
  {
    id: "student.result",
    ver: 2,
    roles: ["student"],
    titleKey: "gd_t_result",
    route: "/result/sample",
    steps: [
      { key: "gd_sres_hello" },
      { key: "gd_sres_score", spot: "result.score" },
      { key: "gd_sres_tabs", spot: "result.tabs" },
      { key: "gd_sres_chart", spot: "result.chart" },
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
    ver: 2,
    roles: ["student"],
    titleKey: "settings_title",
    route: "/settings",
    steps: [
      { key: "gd_sst_hello" },
      { key: "gd_sst_profile", spot: "set.profile" },
      { key: "gd_sst_share", spot: "set.share", since: 2 },
      { key: "gd_sst_big", spot: "set.big" },
      { key: "gd_sst_wake", spot: "set.wake" },
      { key: "gd_sst_guide", spot: "set.guide" },
      { key: "gd_sst_lang", spot: "set.lang" },
      { key: "gd_sst_update", spot: "set.update" },
    ],
  },
  // ---- 교육생 화면 더 (2026-12-05) ----
  { id: "student.lessonQuiz", ver: 1, roles: ["student"], titleKey: "gd_t_lessonQuiz", route: "/lesson-summaries", steps: [{ key: "gd_slq_hello" }] },
  { id: "student.captions", ver: 1, roles: ["student"], titleKey: "cc_pastTitle", route: "/class-captions", steps: [{ key: "gd_scp_hello" }] },
  { id: "student.captionPast", ver: 1, roles: ["student"], titleKey: "gd_t_captionPast", route: "/class-captions", steps: [{ key: "gd_scx_hello" }] },
  { id: "student.note", ver: 1, roles: ["student"], titleKey: "gd_t_note", route: "/lesson-summaries", steps: [{ key: "gd_snote_hello" }] },
  // 회의 받아쓰기 틀린 말 고치기 (박사 승인 2026-12-11): 회의 듣기 화면에 처음 들어오면 한 번 (시작 전 = 안내 줄, 회의 중 = 받아쓰는 칸)
  {
    id: "meeting.fix",
    ver: 2, // 1 은 칸을 못 찾아 아무것도 안 보인 채 본 것으로 끝났을 수 있어 다시 보여 준다

    roles: ["teacher", "admin", "staff"],
    titleKey: "gd_t_meetingFix",
    route: "/meeting",
    // 첫 말풍선은 칸을 짚지 않는다 (칸을 못 찾으면 그 단계를 건너뛰는데, 둘 다 건너뛰면 아무것도 안 보이고 끝나 버린다)
    steps: [{ key: "gd_mfx_hello" }, { key: "gd_mfx_marks", spot: "mt.box" }],
  },
];

/** 교육생 안내를 다른 역할에도 그대로 쓰기 (말이 같은 화면). hello 등 몇 단계만 바꿀 때 swap */
function copyTour(from: string, role: Role, route?: string, swap: Record<string, string> = {}, drop: string[] = [], keepVer = false): Tour {
  const t = TOURS.find((x) => x.id === from)!;
  return {
    ...t,
    id: `${role}.${from.split(".")[1]}`,
    ver: keepVer ? t.ver : 1,
    roles: [role],
    route: route ?? t.route,
    steps: t.steps
      .filter((st) => !drop.includes(st.key))
      .map(({ since, ...st }) => ({ ...st, ...(keepVer && since ? { since } : {}), key: swap[st.key] ?? st.key })),
  };
}

// ---- 교사 (박사 승인 2026-12-05: 교육생 → 교사 → 행정·관리자 순서) ----
TOURS.push(
  {
    id: "teacher.home",
    ver: 3, // 3: 메뉴 재정리 (1212-menu1) — 이미 본 선생님께는 바뀐 탭만 "새로 생겼어요!"로
    roles: ["teacher"],
    titleKey: "tab_teacherBoard",
    route: "/teacher",
    steps: [
      { key: "gd_th_hello" },
      { key: "gd_mn_thMoved", since: 3 },
      { key: "gd_th_inbox", spot: "home.inbox" },
      { key: "gd_th_hero", spot: "tb.hero" },
      { key: "gd_th_attend", spot: "tb.attend", since: 2 },
      { key: "gd_th_care", spot: "tb.care" },
      { key: "gd_th_help", spot: "tb.help" },
      { key: "gd_th_list", spot: "tb.list" },
      { key: "gd_sh_top", spot: "header.tools" },
      { key: "gd_th_tabBoard", spot: "tabbar", slot: [0, 5] },
      { key: "gd_mn_thTabClass", spot: "tabbar", slot: [1, 5], since: 3 },
      { key: "gd_th_tabUpload", spot: "tabbar", slot: [2, 5] },
      { key: "gd_mn_thTabAssess", spot: "tabbar", slot: [3, 5], since: 3 },
      { key: "gd_mn_thTabMore", spot: "tabbar", slot: [4, 5], since: 3 },
      { key: "gd_th_weldy", keyNoWake: "gd_th_weldyTap", spot: "weldy", wake: true },
    ],
  },
  {
    id: "teacher.theory",
    ver: 3, // 2: '이론' 탭이 '수업' 탭이 되고 수업 듣기 웰디가 맨 위로 (1212-menu1). 3: '수업 모음' 카드 하나로 (1222-menu4)
    roles: ["teacher"],
    titleKey: "tab_class",
    route: "/teacher/theory",
    steps: [
      { key: "gd_mn_tcHello" },
      { key: "gd_hub", spot: "theory.hub", since: 3 },
      { key: "gd_st_buddy", spot: "theory.buddy" },
      { key: "gd_tt_daily", spot: "theory.daily" },
      { key: "gd_tt_book", spot: "theory.book" },
      { key: "gd_tt_cards", spot: "theory.cards" },
      { key: "gd_st_units", spot: "theory.units" },
    ],
  },
  // 수업 모음 (1222-menu4)
  { id: "student.classHub", ver: 1, roles: ["student"], titleKey: "hub_title", route: "/class-hub", steps: [{ key: "gd_hub", spot: "hub.past" }] },
  { id: "teacher.classHub", ver: 1, roles: ["teacher"], titleKey: "hub_title", route: "/class-hub", steps: [{ key: "gd_hub", spot: "hub.past" }] },
  { id: "admin.classHub", ver: 1, roles: ["admin"], titleKey: "hub_title", route: "/class-hub", steps: [{ key: "gd_hub", spot: "hub.past" }] },
  copyTour("student.upload", "teacher", "/teacher/upload", { gd_su_hello: "gd_tu_hello" }, ["gd_su_eval"]),
  copyTour("student.community", "teacher", "/teacher/community", { gd_sc_hello: "gd_tc_hello", gd_sc_end: "gd_tc_end" }),
  copyTour("student.records", "teacher", "/my-records", { gd_sr_hello: "gd_tr_hello" }, ["gd_mn_srShort"]),
  copyTour("student.result", "teacher"),
  copyTour("student.tutor", "teacher"),
  copyTour("student.inbox", "teacher", undefined, { gd_sib_hello: "gd_tib_hello" }),
  copyTour("student.notifications", "teacher", undefined, { gd_snt_hello: "gd_tnt_hello" }),
  copyTour("student.popular", "teacher"),
  copyTour("student.studyBoard", "teacher", undefined, { gd_ssb_hello: "gd_tsb_hello" }, ["gd_ssb_me"]),
  copyTour("student.book", "teacher", "/teacher/theory"),
  copyTour("student.settings", "teacher", undefined, {}, [], true),
  { id: "teacher.summaries", ver: 1, roles: ["teacher"], titleKey: "lsum_title", route: "/lesson-summaries", steps: [{ key: "gd_tsm_hello" }, { key: "gd_tsm_draft" }] },
  {
    id: "teacher.lesson",
    ver: 1,
    roles: ["teacher"],
    titleKey: "ls_title",
    route: "/lesson",
    steps: [
      { key: "gd_tls_hello" },
      { key: "gd_tls_start", spot: "ls.start" },
      { key: "gd_tls_live" },
      { key: "gd_tls_voice" },
      { key: "gd_tls_after" },
      { key: "gd_tls_report", spot: "ls.report" },
      { key: "gd_tls_past", spot: "ls.past" },
    ],
  },
  {
    id: "teacher.lessonView",
    ver: 1,
    roles: ["teacher"],
    titleKey: "gd_t_lessonView",
    route: "/lesson",
    steps: [
      { key: "gd_tlv_head", spot: "lv.head" },
      { key: "gd_tlv_full", spot: "lv.full" },
      { key: "gd_tlv_marks", spot: "lv.marks" },
      { key: "gd_tlv_lines" },
      { key: "gd_tlv_report", spot: "lv.report" },
      { key: "gd_tlv_summary", spot: "lv.summary" },
    ],
  },
  {
    id: "teacher.summaryEdit",
    ver: 1,
    roles: ["teacher"],
    titleKey: "gd_t_summaryEdit",
    route: "/lesson",
    steps: [
      { key: "gd_tse_hello" },
      { key: "gd_tse_points", spot: "lse.points" },
      { key: "gd_tse_quiz", spot: "lse.quiz" },
      { key: "gd_tse_send", spot: "lse.send" },
      { key: "gd_tse_report", spot: "lse.report" },
    ],
  },
  {
    id: "teacher.report",
    ver: 1,
    roles: ["teacher"],
    titleKey: "lr_screenTitle",
    route: "/lesson",
    steps: [
      { key: "gd_tlr_head", spot: "lr.head" },
      { key: "gd_tlr_make", spot: "lr.make" },
      { key: "gd_tlr_topics", spot: "lr.topics" },
      { key: "gd_tlr_week", spot: "lr.week" },
      { key: "gd_tlr_end" },
    ],
  },
  {
    id: "teacher.liveOx",
    ver: 1,
    roles: ["teacher"],
    titleKey: "gd_t_liveOx",
    route: "/live-ox",
    steps: [
      { key: "gd_tlo_hello" },
      { key: "gd_tlo_course", spot: "lo.course" },
      { key: "gd_tlo_pick", spot: "lo.pick" },
      { key: "gd_tlo_time", spot: "lo.time" },
      { key: "gd_tlo_send", spot: "lo.send" },
      { key: "gd_tlo_live" },
      { key: "gd_tlo_today", spot: "lo.today" },
    ],
  },
  {
    id: "teacher.assess",
    ver: 1,
    roles: ["teacher"],
    titleKey: "as_manage_title",
    route: "/teacher",
    steps: [
      { key: "gd_tas_hello" },
      { key: "gd_tas_items", spot: "as.items" },
      { key: "gd_tas_sheet", spot: "as.sheet" },
      { key: "gd_tas_exam", spot: "as.exam" },
      { key: "gd_tas_evals", spot: "as.evals" },
    ],
  },
  { id: "teacher.studentView", ver: 1, roles: ["teacher"], titleKey: "gd_t_studentView", route: "/teacher", steps: [{ key: "gd_tsv_hello" }] },
);

// ---- 행정 관리자·시스템관리자 (박사 승인 2026-12-05) ----
const one = (id: string, roles: Role[], titleKey: string, route: string, keys: string[]): Tour => ({
  id,
  ver: 1,
  roles,
  titleKey,
  route,
  steps: keys.map((key) => ({ key })),
});
const courseTour = (role: Role, route: string): Tour => ({
  id: `${role}.course`,
  ver: 1,
  roles: [role],
  titleKey: "gd_t_course",
  route,
  steps: [
    { key: "gd_xco_hello" },
    { key: "gd_th_hero", spot: "tb.hero" },
    { key: "gd_th_care", spot: "tb.care" },
    { key: "gd_th_assess", spot: "tb.assess" },
    { key: "gd_th_help", spot: "tb.help" },
    { key: "gd_th_list", spot: "tb.list" },
  ],
});
TOURS.push(
  {
    id: "staff.home",
    ver: 2, // 2: 메뉴 재정리 (1212-menu1) — 탭 4개
    roles: ["staff"],
    titleKey: "tab_courseBoard",
    route: "/staff",
    steps: [
      { key: "gd_sfh_hello" },
      { key: "gd_mn_sfMoved", since: 2 },
      { key: "gd_sfh_inbox", spot: "home.inbox" },
      { key: "gd_sfh_courses", spot: "st.courses" },
      { key: "gd_sfh_manage", spot: "st.manage" },
      { key: "gd_sh_top", spot: "header.tools" },
      { key: "gd_sfh_tabBoard", spot: "tabbar", slot: [0, 4] },
      { key: "gd_mn_sfTabStatus", spot: "tabbar", slot: [1, 4], since: 2 },
      { key: "gd_mn_sfTabTalk", spot: "tabbar", slot: [2, 4], since: 2 },
      { key: "gd_sfh_tabCommunity", spot: "tabbar", slot: [3, 4] },
      { key: "gd_th_weldy", keyNoWake: "gd_th_weldyTap", spot: "weldy", wake: true },
    ],
  },
  courseTour("staff", "/staff"),
  copyTour("student.community", "staff", "/staff/community", { gd_sc_hello: "gd_tc_hello", gd_sc_end: "gd_tc_end" }),
  copyTour("student.studyBoard", "staff", undefined, { gd_ssb_hello: "gd_xsb_hello" }, ["gd_ssb_me"]),
  copyTour("student.inbox", "staff", undefined, { gd_sib_hello: "gd_xib_hello" }),
  copyTour("student.notifications", "staff"),
  copyTour("student.popular", "staff"),
  copyTour("student.tutor", "staff"),
  copyTour("student.result", "staff"),
  copyTour("student.settings", "staff", undefined, {}, [], true),
  copyTour("teacher.assess", "staff", "/staff"),
  copyTour("teacher.studentView", "staff", "/staff"),
  one("staff.members", ["staff"], "admin_members", "/staff", ["gd_xmem_hello", "gd_xmem_more"]),
  one("staff.courses", ["staff"], "admin_courses", "/staff", ["gd_xcrs_hello"]),

  {
    id: "admin.home",
    ver: 2, // 2: 메뉴 재정리 (1212-menu1) — 첫 화면 한 장을 탭 5개로
    roles: ["admin"],
    titleKey: "admin_title",
    route: "/admin",
    steps: [
      { key: "gd_adh_hello" },
      { key: "gd_mn_adMoved", since: 2 },
      { key: "gd_adh_inbox", spot: "home.inbox" },
      { key: "gd_adh_stats", spot: "ad.stats" },
      { key: "gd_mn_adQuick", spot: "ad.quick", since: 2 },
      { key: "gd_adh_top", spot: "header.tools" },
      { key: "gd_mn_adTab0", spot: "tabbar", slot: [0, 5], since: 2 },
      { key: "gd_mn_adTab1", spot: "tabbar", slot: [1, 5], since: 2 },
      { key: "gd_mn_adTab2", spot: "tabbar", slot: [2, 5], since: 2 },
      { key: "gd_mn_adTab3", spot: "tabbar", slot: [3, 5], since: 2 },
      { key: "gd_mn_adTab4", spot: "tabbar", slot: [4, 5], since: 2 },
      { key: "gd_th_weldy", keyNoWake: "gd_th_weldyTap", spot: "weldy", wake: true },
    ],
  },
  one("admin.boards", ["admin"], "admin_boards", "/boards", ["gd_xbd_hello"]),
  courseTour("admin", "/boards"),
  copyTour("student.community", "admin", "/community", { gd_sc_hello: "gd_tc_hello", gd_sc_end: "gd_tc_end" }),
  copyTour("student.studyBoard", "admin", undefined, { gd_ssb_hello: "gd_xsb_hello" }, ["gd_ssb_me"]),
  copyTour("student.inbox", "admin", undefined, { gd_sib_hello: "gd_xib_hello" }),
  copyTour("student.notifications", "admin"),
  copyTour("student.popular", "admin"),
  copyTour("student.tutor", "admin"),
  copyTour("student.result", "admin"),
  copyTour("student.settings", "admin", undefined, { gd_sst_guide: "gd_adst_guide" }, [], true),
  copyTour("teacher.liveOx", "admin"),
  copyTour("teacher.assess", "admin", "/boards"),
  copyTour("teacher.summaries", "admin"),
  copyTour("teacher.summaryEdit", "admin", "/lesson-summaries"),
  copyTour("teacher.report", "admin", "/lesson-summaries"),
  copyTour("teacher.lessonView", "admin", "/manage/lessons"),
  copyTour("teacher.studentView", "admin", "/boards"),
  one("admin.members", ["admin"], "admin_members", "/manage/members", ["gd_xmem_hello", "gd_xmem_more"]),
  one("admin.courses", ["admin"], "admin_courses", "/manage/courses", ["gd_xcrs_hello"]),
  one("admin.signupSettings", ["admin"], "admin_signupSettings", "/manage/signup-settings", ["gd_xsu_hello"]),
  one("admin.appVersion", ["admin"], "av_title", "/manage/app-version", ["gd_xav_hello"]),
  one("admin.push", ["admin"], "push_title", "/manage/push", ["gd_xpush_hello"]),
  one("admin.lessons", ["admin"], "gd_t_lessonSet", "/manage/lessons", ["gd_xls_hello"]),
  one("admin.glossary", ["admin"], "gl_title", "/manage/glossary", ["gd_xgl_hello"]),
  one("admin.textbooks", ["admin"], "admin_textbooks", "/manage/textbooks", ["gd_xtb_hello"]),
  one("admin.quiz", ["admin"], "qb_title", "/manage/quiz", ["gd_xqb_hello"]),
  one("admin.tutorReports", ["admin"], "tutor_reportsTitle", "/manage/tutor-reports", ["gd_xtr_hello"]),
  one("admin.tutorChecks", ["admin"], "tc_title", "/manage/tutor-checks", ["gd_xtc_hello"]),
  one("admin.criteria", ["admin"], "admin_criteria", "/manage/criteria", ["gd_xcr_hello"]),
  one("admin.rules", ["admin"], "admin_rules", "/manage/rules", ["gd_xru_hello"]),
  one("admin.gameSettings", ["admin"], "gm_setTitle", "/manage/game", ["gd_xgm_hello"]),
  one("admin.gameGrant", ["admin"], "gg_title", "/manage/game-grant", ["gd_xgg_hello"]),
  one("admin.training", ["admin"], "admin_training", "/manage/training", ["gd_xtrn_hello"]),
  // 링크 공유 (2026-12-05): 교육생은 앱 설치 페이지만, 나머지는 자막 프로그램·교실 자막 웹도
  one("student.share", ["student"], "sl_title", "/share-links", ["gd_sl_hello", "gd_sl_btns"]),
  one("teacher.share", ["teacher"], "sl_title", "/share-links", ["gd_sl_helloStaff", "gd_sl_btns"]),
  one("staff.share", ["staff"], "sl_title", "/share-links", ["gd_sl_helloStaff", "gd_sl_btns"]),
  one("admin.share", ["admin"], "sl_title", "/share-links", ["gd_sl_helloStaff", "gd_sl_btns"]),
  // 출석 체크 (새 기능 4번, 2026-12-06)
  one("student.attend", ["student"], "at_checkBtn", "/student", ["gd_at_hello", "gd_at_voice"]),
  one("student.myAttend", ["student"], "at_myTitle", "/my-attendance", ["gd_atm_hello"]),
  one("teacher.attendTake", ["teacher"], "at_takeTitle", "/teacher", ["gd_att_hello", "gd_att_fix"]),
  one("admin.attendTake", ["admin"], "at_takeTitle", "/attendance", ["gd_att_hello", "gd_att_fix"]),
  one("teacher.attendBook", ["teacher"], "at_bookTitle", "/attendance", ["gd_atb_hello", "gd_atb_edit"]),
  one("staff.attendBook", ["staff"], "at_bookTitle", "/attendance", ["gd_atb_hello"]),
  one("admin.attendBook", ["admin"], "at_bookTitle", "/attendance", ["gd_atb_hello", "gd_atb_edit"]),
  one("admin.attendSettings", ["admin"], "at_setTitle", "/manage/attendance", ["gd_ats_hello"]),
  // 안전 점검 체크 (새 기능 7번, 2026-12-06)
  one("student.safety", ["student"], "sf_title", "/safety", ["gd_sf_hello", "gd_sf_duty"]),
  one("student.safetyPpe", ["student"], "sf_ppeTitle", "/safety-ppe", ["gd_sfp_hello"]),
  one("student.safetyDuty", ["student"], "sf_dutyTitle", "/safety-duty", ["gd_sfd_hello"]),
  one("teacher.safety", ["teacher"], "sf_courseTitle", "/safety-course", ["gd_sfc_hello", "gd_sfc_ppe"]),
  one("staff.safety", ["staff"], "sf_courseTitle", "/safety-course", ["gd_sfc_hello"]),
  one("admin.safety", ["admin"], "sf_courseTitle", "/safety-course", ["gd_sfc_hello", "gd_sfc_ppe"]),
  one("teacher.safetyRoster", ["teacher"], "sf_rosterTitle", "/safety-roster", ["gd_sfr_hello", "gd_sfr_duty"]),
  one("admin.safetyRoster", ["admin"], "sf_rosterTitle", "/safety-roster", ["gd_sfr_hello", "gd_sfr_duty"]),
  one("admin.safetySettings", ["admin"], "sf_setTitle", "/manage/safety", ["gd_sfs_hello"]),
);

// 공지·일정 게시판 (새 기능 8번, 2026-12-06)
TOURS.push(
  one("student.notices", ["student"], "nb_title", "/notices", ["gd_nb_hello", "gd_nb_schedule"]),
  one("teacher.notices", ["teacher"], "nb_title", "/notices", ["gd_nb_hello", "gd_nb_write", "gd_nb_schedule"]),
  one("staff.notices", ["staff"], "nb_title", "/notices", ["gd_nb_hello", "gd_nb_writeAll", "gd_nb_schedule"]),
  one("admin.notices", ["admin"], "nb_title", "/notices", ["gd_nb_hello", "gd_nb_writeAll", "gd_nb_schedule"]),
  one("student.notice", ["student"], "nb_noticeTitle", "/notice", ["gd_nbn_hello", "gd_nbn_ack"]),
  one("teacher.notice", ["teacher"], "nb_noticeTitle", "/notice", ["gd_nbn_hello", "gd_nbn_status"]),
  one("staff.notice", ["staff"], "nb_noticeTitle", "/notice", ["gd_nbn_hello", "gd_nbn_status"]),
  one("admin.notice", ["admin"], "nb_noticeTitle", "/notice", ["gd_nbn_hello", "gd_nbn_status"]),
  one("teacher.noticeEdit", ["teacher"], "nb_writeTitle", "/notice-edit", ["gd_nbe_hello", "gd_nbe_important"]),
  one("staff.noticeEdit", ["staff"], "nb_writeTitle", "/notice-edit", ["gd_nbe_hello", "gd_nbe_important"]),
  one("admin.noticeEdit", ["admin"], "nb_writeTitle", "/notice-edit", ["gd_nbe_hello", "gd_nbe_important"]),
  one("teacher.eventEdit", ["teacher"], "nb_eventTitle", "/event-edit", ["gd_nbv_hello"]),
  one("staff.eventEdit", ["staff"], "nb_eventTitle", "/event-edit", ["gd_nbv_hello", "gd_nbv_holiday"]),
  one("admin.eventEdit", ["admin"], "nb_eventTitle", "/event-edit", ["gd_nbv_hello", "gd_nbv_holiday"]),
  one("admin.noticeSettings", ["admin"], "nb_setTitle", "/manage/notice", ["gd_nbs_hello"]),
);

// 문의하기: 오류 문의 · 개선·건의 · 자주 묻는 질문 (박사 승인 2026-12-12)
const fbList = (role: Role): Tour => ({
  id: `${role}.feedback`,
  ver: 1,
  roles: [role],
  titleKey: "fb_title",
  route: "/feedback",
  steps: [
    { key: "gd_fb_hello", spot: "fb.tabs" },
    { key: "gd_fb_list", spot: "fb.list" },
    { key: "gd_fb_write", spot: "fb.write" },
    ...(role === "admin" || role === "staff" ? [{ key: "gd_fb_manage" }] : []),
  ],
});
TOURS.push(
  fbList("student"),
  fbList("teacher"),
  fbList("staff"),
  fbList("admin"),
  ...(["student", "teacher", "staff", "admin"] as Role[]).map((r) =>
    one(`${r}.feedbackWrite`, [r], "fb_writeTitle", "/feedback-write", ["gd_fbw_hello", "gd_fbw_photo", "gd_fbw_next"]),
  ),
  ...(["student", "teacher"] as Role[]).map((r) => one(`${r}.feedbackView`, [r], "fb_viewTitle", "/feedback-view", ["gd_fbv_hello", "gd_fbv_vote"])),
  ...(["staff", "admin"] as Role[]).map((r) => one(`${r}.feedbackView`, [r], "fb_viewTitle", "/feedback-view", ["gd_fbv_hello", "gd_fbv_manage"])),
  one("admin.feedbackSettings", ["admin"], "fb_setTitle", "/manage/feedback", ["gd_fbs_hello"]),
  one("admin.feedbackFaq", ["admin", "staff"], "fb_faqEditTitle", "/feedback-faq", ["gd_fbf_hello"]),
);

// 메뉴 재정리 (1212-menu1): 새 탭마다 짧은 안내 한 장 (화면 위 ? 단추로 다시 보기).
// 첫 말풍선은 칸을 짚지 않는다 (칸을 못 찾아 건너뛰면 아무것도 안 보인 채 본 것으로 끝나므로)
TOURS.push(
  { id: "teacher.assessTab", ver: 1, roles: ["teacher"], titleKey: "tab_assess", route: "/teacher/assess", steps: [{ key: "gd_mn_thTabAssess" }] },
  { id: "teacher.more", ver: 2, roles: ["teacher"], titleKey: "tab_more", route: "/teacher/more", steps: [{ key: "gd_mn_thTabMore", since: 2 }] },
  { id: "staff.status", ver: 1, roles: ["staff"], titleKey: "tab_status", route: "/staff/status", steps: [{ key: "gd_mn_sfTabStatus" }] },
  { id: "staff.talk", ver: 1, roles: ["staff"], titleKey: "tab_talk", route: "/staff/talk", steps: [{ key: "gd_mn_sfTabTalk" }] },
  { id: "admin.people", ver: 1, roles: ["admin"], titleKey: "tab_adPeople", route: "/admin/people", steps: [{ key: "gd_mn_adTab1" }] },
  {
    id: "admin.content",
    ver: 2,
    roles: ["admin"],
    titleKey: "tab_adContent",
    route: "/admin/content",
    steps: [
      { key: "gd_mn_adTab2", since: 2 },
      { key: "gd_adh_system", spot: "ad.training", since: 2 },
    ],
  },
  { id: "admin.features", ver: 2, roles: ["admin"], titleKey: "tab_adFeatures", route: "/admin/features", steps: [{ key: "gd_mn_adTab3", since: 2 }] },
  {
    id: "admin.ops",
    ver: 2,
    roles: ["admin"],
    titleKey: "tab_adOps",
    route: "/admin/ops",
    steps: [{ key: "gd_mn_adTab4", since: 2 }],
  },
);
