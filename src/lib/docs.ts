/**
 * 화면 내용 → PDF 내용(DocSpec) 만들기 (공유·저장 단추용, 2026-12-11).
 * 글은 화면에 보이는 언어 그대로 넣는다. 서버(/docs/pdf)가 PDF 로 만든다.
 */
import type { TFunction } from "i18next";

import type {
  AiReport,
  AttendMe,
  DocBlock,
  DocSpec,
  LessonLine,
  LessonNote,
  LessonQuizResult,
  LessonReport,
  LessonSummary,
  Meeting,
  MyAssess,
  MyExamDetail,
  MyExamResult,
  MyLessonQuizQ,
  PastCaptionText,
  ScoreInfo,
  Submission,
  SubmissionListItem,
} from "@/lib/api";
import { defectName } from "@/lib/defects";

const pad = (n: number) => String(n).padStart(2, "0");

/** 기기 시간대 기준 YYYY-MM-DD (파일 이름용) */
export function dayOf(iso?: string | null) {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
/** 기기 시간대 기준 YYYY-MM-DD HH:MM */
export function timeOf(iso?: string | null) {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return "";
  return `${dayOf(iso)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
/** 초 → 00:00 */
const clock = (s: number) => `${pad(Math.floor(s / 60))}:${pad(Math.floor(s % 60))}`;
const made = (t: TFunction) => t("sh_madeAt", { at: timeOf() });

/** 받아쓴 글 (수업·회의 같이 씀): 시간 · 말한 사람 · 내용 */
function linesBlocks(t: TFunction, lines: LessonLine[]): DocBlock[] {
  return [
    {
      t: "table",
      head: [t("sh_colTime"), t("sh_colSpeaker"), t("sh_colText")],
      w: [11, 13, 76],
      rows: lines.map((l, i) => [clock(l.at_s), l.speaker && l.speaker !== lines[i - 1]?.speaker ? t("ls_speaker", { n: l.speaker }) : "", l.text]),
    },
  ];
}

export function meetingTextDoc(m: Meeting, lines: LessonLine[], when: string, t: TFunction): DocSpec {
  const title = m.title || t("mt_untitled");
  return {
    title: `${title} · ${t("sh_transcript")}`,
    sub: [when, m.place, made(t)].filter(Boolean).join(" · "),
    file: `${dayOf(m.started_at)} ${title} ${t("sh_transcript")}`,
    blocks: linesBlocks(t, lines),
  };
}

export function lessonTextDoc(
  l: { course_name: string; started_at: string; seconds: number },
  lines: LessonLine[],
  marks: { at_s: number; count: number; ko: string }[],
  t: TFunction,
): DocSpec {
  const blocks: DocBlock[] = [];
  if (marks.length) {
    blocks.push({ t: "h", x: t("ls_marksTitle") });
    blocks.push({ t: "table", head: [t("sh_colTime"), t("sh_colCount"), t("sh_colText")], w: [11, 13, 76], rows: marks.map((m) => [clock(m.at_s), t("ls_marksCount", { n: m.count }), m.ko]) });
  }
  blocks.push({ t: "h", x: t("sh_transcript") });
  blocks.push(...linesBlocks(t, lines));
  return {
    title: `${l.course_name} · ${t("sh_lessonText")}`,
    sub: [timeOf(l.started_at), clock(l.seconds), made(t)].join(" · "),
    file: `${dayOf(l.started_at)} ${l.course_name} ${t("sh_lessonText")}`,
    blocks,
  };
}

export function summaryDoc(s: Pick<LessonSummary, "title" | "course_name" | "lesson_at" | "points" | "qa" | "terms" | "translated">, t: TFunction): DocSpec {
  const blocks: DocBlock[] = [{ t: "h", x: t("lsum_points") }, { t: "list", items: s.points }];
  if (s.qa.length) {
    blocks.push({ t: "h", x: t("lsum_qa") });
    s.qa.forEach((x) => blocks.push({ t: "p", x: `Q. ${x.q}\nA. ${x.a}` }));
  }
  if (s.terms.length) {
    blocks.push({ t: "h", x: t("lsum_terms") });
    blocks.push({ t: "kv", rows: s.terms.map((x) => [x.term, x.meaning]) });
  }
  if (s.translated) blocks.push({ t: "small", x: t("lsum_translated") });
  return {
    title: s.title,
    sub: [dayOf(s.lesson_at), s.course_name, t("sh_lessonSummary")].join(" · "),
    file: `${dayOf(s.lesson_at)} ${s.course_name} ${t("sh_lessonSummary")}`,
    blocks,
  };
}

export function captionDoc(d: PastCaptionText, lang: string, t: TFunction): DocSpec {
  const blocks: DocBlock[] = [];
  if (lang !== "ko" && d.tr) blocks.push({ t: "h", x: t("sh_myLang") }, { t: "p", x: d.tr });
  if (d.ko) blocks.push({ t: "h", x: t("sh_korean") }, { t: "p", x: d.ko });
  if (!blocks.length) blocks.push({ t: "p", x: t("ls_viewNone") });
  return {
    title: `${d.lesson.course_name} · ${t("sh_caption")}`,
    sub: [timeOf(d.lesson.started_at), clock(d.lesson.seconds)].join(" · "),
    file: `${dayOf(d.lesson.started_at)} ${d.lesson.course_name} ${t("sh_caption")}`,
    blocks,
  };
}

export function noteDoc(n: LessonNote, t: TFunction): DocSpec {
  const blocks: DocBlock[] = [];
  if (n.lesson_title) blocks.push({ t: "small", x: t("lr_noteLesson", { title: n.lesson_title }) });
  blocks.push({ t: "p", x: n.body });
  if (n.translated) blocks.push({ t: "small", x: t("lsum_translated") });
  return { title: n.title, sub: [dayOf(n.sent_at ?? n.created_at), n.course_name].filter(Boolean).join(" · "), file: `${dayOf(n.sent_at ?? n.created_at)} ${n.title}`, blocks };
}

/** 교사용 헷갈린 것 보고 */
export function lessonReportDoc(r: LessonReport, t: TFunction): DocSpec {
  const s = r.sources;
  const blocks: DocBlock[] = [
    { t: "small", x: t("lr_sources", { marks: s.marks, markStudents: s.mark_students, quiz: s.quiz_students, ox: s.ox, tutor: s.tutor, students: s.students }) },
  ];
  r.topics.forEach((tp, i) => {
    blocks.push({ t: "h", x: `${i + 1}. ${tp.title}` });
    if (tp.tip) blocks.push({ t: "p", x: tp.tip });
    if (tp.marks.length) blocks.push({ t: "table", head: [t("sh_colTime"), t("sh_colCount"), t("sh_colText")], w: [11, 13, 76], rows: tp.marks.map((m) => [clock(m.at_s), m.count, m.ko]) });
    const qs = [
      ...tp.quiz.map((q) => [q.question, `${q.correct}/${q.answered}`, q.names.join(", ")]),
      ...tp.ox.map((q) => [`OX · ${q.question}`, `${q.correct}/${q.answered}`, q.names.join(", ")]),
    ];
    if (qs.length) blocks.push({ t: "table", head: [t("sh_colQuestion"), t("sh_colRight"), t("sh_colWrongWho")], w: [58, 12, 30], rows: qs });
  });
  if (r.help.length) {
    blocks.push({ t: "h", x: t("lr_help") }, { t: "small", x: t("lr_helpDesc", { n: r.help_min }) });
    blocks.push({ t: "list", items: r.help.map((h) => t("lr_helpRow", { name: h.name, marks: h.marks, wrong: h.wrong })) });
  }
  return {
    title: `${r.title || t("lr_screenTitle")}`,
    sub: [r.lesson_at ? dayOf(r.lesson_at) : "", r.course_name, t("lr_screenTitle")].filter(Boolean).join(" · "),
    file: `${r.lesson_at ? dayOf(r.lesson_at) : dayOf()} ${r.course_name} ${t("lr_screenTitle")}`,
    blocks,
  };
}

const OXL = ["O", "X"];
const CIRCLE = ["①", "②", "③", "④"];

/** 교육생: 내 복습 문제 풀이 */
export function myQuizDoc(title: string, qs: MyLessonQuizQ[], t: TFunction): DocSpec {
  const right = qs.filter((q) => q.mine?.correct).length;
  const ans = (q: MyLessonQuizQ, v: string | number | null | undefined) => {
    if (v == null || v === "") return "—";
    if (q.kind === "ox") return OXL[Number(v)] ?? String(v);
    if (q.kind === "mc") return `${CIRCLE[Number(v)] ?? ""} ${q.choices[Number(v)] ?? ""}`.trim();
    return String(v);
  };
  const blocks: DocBlock[] = [{ t: "h", x: `${t("sh_myScore")}: ${right} / ${qs.length}` }];
  qs.forEach((q, i) => {
    blocks.push({ t: "h", x: `${i + 1}. ${q.question}` });
    if (q.kind === "mc") blocks.push({ t: "list", items: q.choices.map((c, k) => `${CIRCLE[k]} ${c}`) });
    const rows: (string | number | null)[][] = [
      [t("ex_my_mine"), `${ans(q, q.mine?.answer)}  ${q.mine?.correct == null ? "" : q.mine.correct ? "✔" : "✘"}`],
      [q.kind === "ox" || q.kind === "mc" ? t("ex_my_answer") : t("ex_my_model"), q.kind === "ox" || q.kind === "mc" ? ans(q, q.answer ?? null) : q.model_answer ?? ""],
    ];
    if (q.mine?.feedback) rows.push([t("sh_feedback"), q.mine.feedback]);
    if (q.explanation) rows.push([t("ex_my_expl"), q.explanation]);
    blocks.push({ t: "kv", rows });
  });
  return { title: `${title || t("lq_retryTitle")} · ${t("sh_quiz")}`, sub: made(t), file: `${dayOf()} ${title} ${t("sh_quiz")}`, blocks };
}

/** 교사: 복습 문제 결과 */
export function quizResultDoc(title: string, res: LessonQuizResult, answerText: (q: LessonQuizResult["questions"][number]) => string, t: TFunction): DocSpec {
  const blocks: DocBlock[] = [{ t: "p", x: t("lq_resultDone", { done: res.done, n: res.students }) }];
  blocks.push({
    t: "table",
    head: ["#", t("sh_colQuestion"), t("sh_colAnswer"), t("sh_colRight")],
    w: [6, 56, 24, 14],
    rows: res.questions.map((q, i) => [i + 1, q.question, answerText(q), q.rate == null ? "—" : `${q.correct}/${q.answered - q.pending.length} (${q.rate}%)`]),
  });
  if (res.not_done.length) blocks.push({ t: "small", x: t("lq_resultNotDone", { names: res.not_done.join(", ") }) });
  return { title: `${title} · ${t("lq_resultTitle")}`, sub: made(t), file: `${dayOf()} ${title} ${t("lq_resultTitle")}`, blocks };
}

/** 교육생: 출석 기록 (한 달) */
export function myAttendDoc(month: string, d: AttendMe, statusLabel: (s: string) => string, t: TFunction, who?: string): DocSpec {
  const c = d.counts ?? {};
  const blocks: DocBlock[] = [
    {
      t: "kv",
      rows: [
        [t("at_rate"), d.rate == null ? "—" : `${d.rate}%`],
        ...(["present", "late", "absent", "early", "excused"] as const).map((k) => [t(`at_s_${k}`), c[k] ?? 0]),
      ],
    },
  ];
  const recs = d.records ?? [];
  blocks.push({ t: "h", x: t("at_listTitle") });
  blocks.push(
    recs.length
      ? { t: "table", head: [t("sh_colDay"), t("sh_colTime"), t("sh_colStatus"), t("sh_colNote")], w: [20, 14, 18, 48], rows: recs.map((r) => [r.day, r.checked_at ? timeOf(r.checked_at).slice(11) : "", statusLabel(r.status), r.note ?? ""]) }
      : { t: "p", x: t("at_noRecords") },
  );
  return { title: `${t("sh_myAttend")} · ${month.replace("-", ".")}`, sub: [who, made(t)].filter(Boolean).join(" · "), file: `${t("sh_myAttend")} ${month}`, blocks };
}

/** 용접 분석 결과 한 장 */
export function weldResultDoc(
  data: Submission,
  side: "front" | "back",
  t: TFunction,
  info: string,
  report: { report: AiReport; score: ScoreInfo } | null,
): DocSpec {
  const back = side === "back" && data.back ? data.back : null;
  const res = back ? back.result : data.result;
  const sc = back ? back.score : data.score;
  const photo = back ? back.photo_url : data.photo_url;
  const check = back ? back.check_url : data.check_url;
  const bead = res?.bead;
  const blocks: DocBlock[] = [];
  if (sc) {
    const p = sc.parts;
    blocks.push({ t: "h", x: `${sc.score} ${t("hm_points")} · ${t("report_verdictLabel")} ${t(sc.verdict === "pass" ? "report_pass" : "report_fail")}` });
    const rows: (string | number | null)[][] = [
      [t("report_partWidth"), `${p.width.points} / ${p.width.max}`],
      [t("report_partStraight"), `${p.straight.points} / ${p.straight.max}`],
    ];
    if (p.height && "points" in p.height) rows.push([t("laser_part"), `${p.height.points} / ${p.height.max}`]);
    rows.push([t("dot_defects"), `${p.defects.points} / ${p.defects.max}`]);
    blocks.push({ t: "kv", rows });
  }
  if (bead) {
    const rows: (string | number | null)[][] = [
      [t("result_widthMean"), `${bead.width.mean_mm.toFixed(1)} mm`],
      [t("result_widthMin"), `${bead.width.min_mm.toFixed(1)} mm`],
      [t("result_widthMax"), `${bead.width.max_mm.toFixed(1)} mm`],
      [t("result_widthStd"), `${bead.width.std_mm.toFixed(2)} mm`],
      [t("result_straightness"), `${bead.straightness.max_dev_mm.toFixed(2)} mm`],
      [t("result_length"), `${bead.length_mm.toFixed(0)} mm`],
    ];
    if (res?.height?.status === "ok" && res.height.mean_mm != null) rows.push([t("laser_part"), `${res.height.mean_mm.toFixed(1)} mm`]);
    rows.push([t("result_defects"), res?.defects?.length ? res.defects.map((d) => defectName(d.type)).join(", ") : t("defect_none")]);
    blocks.push({ t: "h", x: t("sh_measure") }, { t: "kv", rows });
  }
  if (check) blocks.push({ t: "img", url: check, cap: t("result_checkImage") });
  if (photo) blocks.push({ t: "img", url: photo, cap: t("sh_photo") });
  if (report) {
    const r = report.report;
    blocks.push({ t: "h", x: t("result_tabReport") }, { t: "p", x: r.summary });
    if (r.strengths.length) blocks.push({ t: "h", x: t("report_strengths") }, { t: "list", items: r.strengths });
    if (r.improvements.length) blocks.push({ t: "h", x: t("report_improvements") }, { t: "list", items: r.improvements });
    if (r.practice.length) blocks.push({ t: "h", x: t("report_practice") }, { t: "list", items: r.practice });
    if (r.comparison) blocks.push({ t: "h", x: t("report_comparison") }, { t: "p", x: r.comparison });
  }
  blocks.push({ t: "small", x: t("report_note") });
  const who = data.owner_name ?? "";
  return {
    title: `${t("result_title")}${back ? ` (${t("sh_back")})` : ""}`,
    sub: [who, info, timeOf(data.created_at)].filter(Boolean).join(" · "),
    file: `${dayOf(data.created_at)} ${who ? `${who} ` : ""}${info.replace(/ · /g, " ")} ${t("result_title")}`,
    blocks,
  };
}

/** 누적 분석: 지난 분석 표 */
export function historyDoc(rows: SubmissionListItem[], group: string, t: TFunction, who?: string | null): DocSpec {
  const ok = rows.filter((r) => r.status === "ok");
  const scores = ok.map((r) => r.score).filter((v): v is number => v != null);
  const avg = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null;
  const blocks: DocBlock[] = [
    {
      t: "kv",
      rows: [
        [t("sh_count"), ok.length],
        [t("sh_avgScore"), avg ?? "—"],
        [t("sh_bestScore"), scores.length ? Math.max(...scores) : "—"],
      ],
    },
    {
      t: "table",
      head: [t("sh_colDay"), t("sh_colKind"), t("sh_colScore"), t("result_widthMean"), t("result_straightness"), t("result_defects")],
      w: [15, 22, 10, 15, 15, 23],
      rows: [...rows]
        .sort((a, b) => a.created_at.localeCompare(b.created_at))
        .map((r) => [
          dayOf(r.created_at),
          [r.process, r.position].filter(Boolean).join(" "),
          r.score ?? "—",
          r.width_mean_mm != null ? `${r.width_mean_mm.toFixed(1)} mm` : "—",
          r.straight_max_dev_mm != null ? `${r.straight_max_dev_mm.toFixed(2)} mm` : "—",
          r.status !== "ok" ? t("sh_failed") : r.defect_types?.length ? r.defect_types.map(defectName).join(", ") : t("defect_none"),
        ]),
    },
  ];
  return { title: `${t("records_analysis")} · ${group}`, sub: [who, made(t)].filter(Boolean).join(" · "), file: `${dayOf()} ${who ? `${who} ` : ""}${t("records_analysis")}`, blocks };
}

/** 웰디와 나눈 대화 */
export function tutorDoc(msgs: { who: "me" | "buddy"; text: string }[], t: TFunction): DocSpec {
  return {
    title: t("sh_tutorTitle"),
    sub: made(t),
    file: `${dayOf()} ${t("sh_tutorTitle")}`,
    blocks: msgs.filter((m) => m.text.trim()).map((m) => ({ t: "kv", rows: [[m.who === "me" ? t("sh_me") : t("sh_weldy"), m.text]], w: [16, 84] }) as DocBlock),
  };
}

/** 교육생: 내 평가 결과 (시험 목록 + 과정별 평가표) */
export function myAssessDoc(d: MyAssess, exams: MyExamResult[], t: TFunction, who?: string): DocSpec {
  const blocks: DocBlock[] = [];
  if (exams.length) {
    blocks.push({ t: "h", x: t("ex_my_title") });
    blocks.push({
      t: "table",
      head: [t("sh_colExam"), t("sh_colScore"), t("sh_colResult")],
      w: [60, 15, 25],
      rows: exams.map((e) => [e.title, e.absent ? "—" : e.score, e.absent ? t("ex_scores_absent") : t(e.passed ? "ex_my_passed" : "ex_my_failed")]),
    });
  }
  d.courses.forEach((c) => {
    blocks.push({ t: "h", x: `${c.course.name} · ${t("as_total")} ${t("as_points", { n: c.total })} (${t("as_of", { n: c.weight_sum })})` });
    blocks.push({
      t: "table",
      head: [t("as_col_item"), t("as_col_weight"), t("as_col_score"), t("as_col_applied")],
      w: [52, 16, 16, 16],
      rows: c.items.map((i) => [`${i.name} (${t(i.kind === "theory" ? "as_kind_theory" : "as_kind_practice")})`, i.weight, i.score ?? (i.waiting ? t("as_waiting") : "—"), i.applied ?? "—"]),
    });
    blocks.push({ t: "small", x: t("as_my_legend") });
  });
  return { title: t("sh_myAssess"), sub: [who, made(t)].filter(Boolean).join(" · "), file: `${dayOf()} ${who ? `${who} ` : ""}${t("sh_myAssess")}`, blocks };
}

/** 교육생: 이론 시험 결과 한 개 (문항별 내 답·정답·해설) */
export function myExamDoc(d: MyExamDetail, t: TFunction, who?: string): DocSpec {
  const e = d.exam;
  const ans = (q: MyExamDetail["questions"][number], v: number | string | null) => {
    if (v === null || v === undefined || v === "") return t("ex_my_noAnswer");
    if (q.kind === "ox") return v === 0 ? "O" : "X";
    if (q.kind === "mc" && typeof v === "number") return `${CIRCLE[v]} ${q.choices[v] ?? ""}`;
    return String(v);
  };
  const blocks: DocBlock[] = [];
  if (e.absent) blocks.push({ t: "h", x: t("ex_scores_absent") });
  else {
    blocks.push({ t: "h", x: `${t("ex_my_score", { n: e.score })} · ${t(e.passed ? "ex_my_passed" : "ex_my_failed")}` });
    blocks.push({ t: "small", x: t("ex_my_detail", { raw: e.raw_score, max: e.max_score, pass: e.pass_score, form: e.form }) });
  }
  d.questions.forEach((q) => {
    blocks.push({ t: "h", x: `${q.correct ? "✔" : "✘"} ${q.no}. ${q.question}  (${q.got}/${q.points})` });
    if (q.kind === "mc") blocks.push({ t: "list", items: q.choices.map((c, i) => `${CIRCLE[i]} ${c}`) });
    const rows: (string | number | null)[][] = [[t("ex_my_mine"), ans(q, q.mine)]];
    if (q.kind === "ox" || q.kind === "mc") rows.push([t("ex_my_answer"), ans(q, q.answer)]);
    else rows.push([t(q.kind === "word" ? "ex_my_answer" : "ex_my_model"), [q.model_answer, ...(q.kind === "word" ? q.accept : [])].filter(Boolean).join(", ")]);
    if (q.explanation) rows.push([t("ex_my_expl"), `${q.explanation}${q.page ? ` (${t("ex_q_page", { n: q.page })})` : ""}`]);
    blocks.push({ t: "kv", rows });
  });
  return { title: e.title, sub: [who, made(t)].filter(Boolean).join(" · "), file: `${e.title}${who ? ` ${who}` : ""}`, blocks };
}

/** 교육생: 선급 시험 (합격 자격 + 지난 결과) */
export function myCertDoc(
  quals: { name: string; passed: string; range: string }[],
  past: { name: string; when: string; result: string; detail: string[]; note: string }[],
  t: TFunction,
  who?: string,
): DocSpec {
  const blocks: DocBlock[] = [];
  if (quals.length) {
    blocks.push({ t: "h", x: t("ce_myQuals") });
    blocks.push({ t: "table", head: [t("sh_colExam"), t("sh_colDay"), t("sh_colRange")], w: [34, 22, 44], rows: quals.map((q) => [q.name, q.passed, q.range]) });
  }
  if (past.length) {
    blocks.push({ t: "h", x: t("ce_pastTitle") });
    blocks.push({ t: "table", head: [t("sh_colExam"), t("sh_colDay"), t("sh_colResult"), t("sh_colNote")], w: [24, 20, 16, 40], rows: past.map((x) => [x.name, x.when, x.result, [...x.detail, x.note].filter(Boolean).join("\n")]) });
  }
  return { title: t("sh_myCert"), sub: [who, made(t)].filter(Boolean).join(" · "), file: `${dayOf()} ${who ? `${who} ` : ""}${t("sh_myCert")}`, blocks };
}
