import type { TFunction } from "i18next";

import type { PracticeEval } from "@/lib/api";

/** "12/10 13:00" (휴대폰 시간대 기준) */
export function shortTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 시각만 "17:00" (오늘이면) 아니면 "12/10 17:00" */
export function untilTime(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  if (d.toDateString() === now.toDateString()) return `${p(d.getHours())}:${p(d.getMinutes())}`;
  return shortTime(iso);
}

/** 평가 조건 한 줄: "평판 · SMAW · 2F · CS" (비어 있는 조건은 빼고) */
export function evalCondition(t: TFunction, e: Pick<PracticeEval, "work_type" | "process" | "position" | "material">): string {
  return [t(`work_${e.work_type}`), e.process, e.position, e.material].filter(Boolean).join(" · ");
}

/** "2026-12-10 13:00" 같은 글을 시각으로. 못 읽으면 null */
export function parseLocal(text: string): Date | null {
  const m = text.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
  return Number.isNaN(d.getTime()) ? null : d;
}

export function localText(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 반영 점수 = 받은 점수 × 가중치 ÷ 100 (소수 첫째 자리) */
export const applied = (score: number, weight: number) => Math.round((score * weight) / 10) / 10;

/** 서버 오류 코드 → 화면 문구 열쇠 */
export function assessErrorKey(code?: string): string {
  switch (code) {
    case "eval_condition":
    case "eval_not_open":
    case "eval_no_tries":
    case "eval_back_required":
    case "eval_students_only":
    case "item_in_use":
    case "reason_required":
    case "bad_time":
    case "eval_has_photos":
    case "name_required":
      return `as_err_${code}`;
    default:
      return "error_network";
  }
}

/** 이론 시험(E2) 서버 오류 코드 → 화면 문구 열쇠 */
export function examErrorKey(code?: string): string {
  if (!code) return "error_network";
  if (code === "ai_not_configured" || code === "ai_key_invalid") return "ex_err_ai_setup";
  if (code === "ai_busy" || code === "dq_ai_failed") return "ex_err_ai_failed";
  if (code === "bad_time") return "as_err_bad_time";
  const known = [
    "ex_title_required", "ex_bad_item", "ex_bad_book", "ex_too_many", "ex_diff_sum", "ex_question_required",
    "ex_answer_required", "ex_choices_4", "ex_rubric_required", "ex_locked_kind", "ex_no_range", "ex_no_counts",
    "ex_bank_empty", "ex_empty", "ex_unchecked", "exam_locked", "exam_generating", "ex_has_results", "ex_not_locked", "ex_bad_form", "ex_app_open", "ex_app_closed", "ex_bad_minutes", "ex_bad_code", "too_many_tries", "ex_has_paper", "ex_submitted", "ex_time_over", "ex_not_entered", "ex_app_doing", "ex_app_absent", "ex_ai_mark_off", "ex_no_short", "ex_no_app_answers", "ex_ai_marking", "ex_need_marking", "ex_no_results", "ex_results_closed", "ex_no_result",
    "final_ai_off", "final_ai_failed", "final_ai_running", "final_ai_nothing", "final_empty",
    "ex_retake_item", "ex_retake_not_done", "ex_retake_nobody", "ex_bank_not_done", "ex_bank_no_book", "ex_tr_off", "ex_tr_lang",
  ];
  return known.includes(code) ? `ex_err_${code}` : "error_network";
}
