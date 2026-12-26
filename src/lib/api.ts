import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import { Platform } from "react-native";

import { APP_BUILD } from "@/lib/appUpdate";
import { setOnline } from "@/lib/netStatus";

// 분석 서버 주소 (비밀 아님). app.json 의 expo.extra.apiUrl 에서 읽는다.
export const API_URL: string =
  (Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl ?? "https://ai-wep-server.onrender.com";

const DEVICE_KEY = "aiwep.deviceId";
const TOKEN_KEY = "aiwep.token";

/** 휴대폰마다 한 번 만드는 번호. 로그인 전 기록을 계정으로 가져올 때와 시험용 휴대폰 확인에 쓴다. */
export async function getDeviceId(): Promise<string> {
  const saved = await AsyncStorage.getItem(DEVICE_KEY);
  if (saved) return saved;
  const hex = () => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, "0");
  const id = `${hex()}${hex()}-${hex()}-${hex()}-${hex()}-${hex()}${hex()}${hex()}`;
  await AsyncStorage.setItem(DEVICE_KEY, id);
  return id;
}

// ---- 로그인 토큰 (로그아웃 전까지 휴대폰에 저장) ----

let token: string | null = null;
let onUnauthorized: (() => void) | null = null;

export async function loadToken(): Promise<string | null> {
  token = await AsyncStorage.getItem(TOKEN_KEY);
  return token;
}

export async function saveToken(t: string | null): Promise<void> {
  token = t;
  if (t) await AsyncStorage.setItem(TOKEN_KEY, t);
  else await AsyncStorage.removeItem(TOKEN_KEY);
}

let onTooOld: (() => void) | null = null;
/** 서버가 "설치본이 너무 오래됐어요(426)"라고 하면 부를 함수 (AppUpdateGate 가 등록) */
export function setTooOldHandler(fn: (() => void) | null) {
  onTooOld = fn;
}

/** 서버가 "다시 로그인하세요(401)"라고 하면 부를 함수 (세션 화면이 등록) */
export function setUnauthorizedHandler(fn: (() => void) | null) {
  onUnauthorized = fn;
}

function authHeaders(): Record<string, string> {
  const h: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
  // 설치본 번호: 서버가 너무 오래된 설치본을 426(app_too_old)으로 돌려보낼 때 쓴다 (웹·Expo Go 는 없음)
  if (APP_BUILD) h["X-App-Build"] = String(APP_BUILD);
  return h;
}

export type Role = "student" | "teacher" | "staff" | "admin";

export type Course = { id: string; name: string };

export type Me = {
  id: string;
  login_id: string;
  name: string;
  role: Role;
  email: string | null;
  status: string;
  must_change_password: boolean;
  /** 행정 관리자 추가 권한 (시스템관리자가 부여) */
  permissions?: { manage_courses: boolean; manage_members: boolean; manage_feedback?: boolean };
  courses: Course[];
  /** 프로필 사진 (서명 주소는 바뀌어도 key 는 그대로라 캐시가 유지된다) */
  avatar_url?: string | null;
  avatar_key?: string | null;
  /** 사진 필수인데 아직 없음 → 로그인 뒤 사진 올리기 화면 */
  needs_avatar?: boolean;
  /** 계정에 기억한 앱 언어 (없으면 아직 안 정함) */
  lang?: string | null;
  /** 개인정보처리방침·이용약관에 아직(또는 바뀐 판에) 동의하지 않음 → 로그인 뒤 동의 화면 */
  needs_consent?: boolean;
  consent_version?: string | null;
  consented_at?: string | null;
  /** 내 용접 사진을 AI 학습에 써도 되는지 (선택 동의) */
  ai_training?: boolean | null;
};
/** 계정별 앱 언어 저장 (점검 방2) */
export const saveMyLang = (lang: string) => request<{ ok: boolean }>("/me/lang", json("PUT", { lang }), 8000);

/** 이름 옆 둥근 사진 */
export type AvatarFields = { avatar_url?: string | null; avatar_key?: string | null };
/** 목록에 함께 보이는 비드 그림 (확인 그림 작은 판) */
export type BeadFields = { bead_url?: string | null; bead_key?: string | null; bead_ratio?: number | null };

export type AuthResult = { token: string; user: Me } | { pending: true };

export type Status = "ok" | "processing" | "marker_not_found" | "no_bead" | "roboflow_failed" | string;

export type SubmissionSummary = {
  id: string;
  status: Status;
  /** 6-5: 평판/배관 (예전 기록 = 평판) */
  work_type?: "plate" | "pipe";
  pipe_od_mm?: number | null;
  process: string | null;
  position: string | null;
  material: string | null;
  created_at: string;
  width_mean_mm: number | null;
  straight_max_dev_mm: number | null;
  defect_count: number | null;
  /** 이면 사진도 올린 기록 (목록에 "정면·이면" 표시) */
  has_back?: boolean;
  /** 평가로 올린 사진: 교사 확인 상태와 확정 점수 (평가 E1) */
  eval?: { status: EvalStatus; score: number | null; specimen_no: string | null };
};

/** 내 기록 목록 한 줄: 요약 + 누적 분석(추이·비교·결함 통계)용 값 */
export type SubmissionListItem = SubmissionSummary & {
  width_std_mm?: number | null;
  width_min_mm?: number | null;
  width_max_mm?: number | null;
  defect_types?: string[];
  /** 5단계 점수(100점)·AI 예비판정. 분석 실패면 null */
  score?: number | null;
  verdict?: Verdict | null;
  /** AI 윤곽 검토에서 '윤곽 확인 필요' (볼 수 있는 사람에게만 옴) */
  outline_check?: boolean;
} & BeadFields;

export type Verdict = "pass" | "fail";

/** 서버 scoring.py 가 정해진 공식으로 계산한 점수 (AI가 정하지 않음) */
export type ScoreInfo = {
  score: number;
  verdict: Verdict;
  fail_reasons: string[];
  /** 점수가 pass_score 미만이라 불합격 */
  fail_low_score?: boolean;
  pass_score?: number;
  parts: {
    width: { points: number; max: number; value_mm: number };
    straight: { points: number; max: number; value_mm: number };
    defects: { points: number; max: number; items: { type: string; minus: number }[] };
    /** 비드 높이 (레이저 사진, 관리자가 켰을 때). 못 쟀으면 measured=false (나머지 세 항목을 100점으로 환산) */
    height?: HeightPart | { measured: false; enabled: boolean };
    /** 평판 필렛 (kind = "fillet"): 치수·형상. 이때 width 는 max 0 (예전 앱용 자리) */
    size?: FilletSizePart;
    shape?: FilletShapePart;
  };
  kind?: "butt" | "fillet";
  /** 높이를 못 재서 나머지 항목을 100점으로 환산했는지 */
  scaled?: boolean;
};
export type HeightPart = {
  points: number;
  max: number;
  lines: number;
  lines_ok: number;
  spread_mm: number;
  mean_mm: number;
  /** 줄마다 허용 높이 (그 자리 비드 폭으로 계산) */
  limits_mm?: number[];
};
export const heightMeasured = (h: ScoreInfo["parts"]["height"]): h is HeightPart => !!h && "points" in h;

/** AI 종합리포트 (선택한 언어로 작성됨) */
export type AiReport = {
  summary: string;
  strengths: string[];
  improvements: string[];
  practice: string[];
  comparison: string;
};

export type ReportResponse = {
  report: AiReport;
  score: ScoreInfo;
  cached: boolean;
  limit: number;
  remaining?: number;
};

/** 확인 그림 배치 (4단계 이후 결과만): 그림 왼쪽·오른쪽 끝 = 시작에서 몇 mm.
 * dev_sign 을 직진도 이탈값에 곱하면 그림 위쪽이 그래프 + 쪽이 된다. */
export type CheckLayout = { x_start_mm: number; x_end_mm: number; width: number; height: number; dev_sign: number };

/** 윤곽 2차 검토 (Claude 비전): 측정에 쓴 가장자리가 비드 끝을 따라가는지 */
export type OutlineReview = {
  status: "ok" | "check" | "failed";
  reason?: "none" | "cuts_into_bead" | "includes_plate" | "shadow" | "glare" | "spatter" | "other";
  where?: "none" | "start" | "middle" | "end" | "whole";
};

/** 사진 검사 (서버 engine/photo_check.py): 측정이 틀리기 쉬운 사진이면 다시 찍기 이유 */
export type PhotoIssue = "marker_small" | "tilted" | "blurry" | "glare";
export type PhotoCheck = { issues: PhotoIssue[]; metrics?: Record<string, number> };

/** 레이저로 잰 비드 높이 (서버 engine/laser_height.py). 관리자가 켜고 평판 맞대기일 때만 */
export type LaserHeight = {
  status: "ok" | "no_laser" | "no_block" | "unclear";
  block_mm: number;
  k?: number;
  /** 줄마다: 비드 시작에서 거리, 토우를 이은 선 기준 높이, 게이지 방식 값, 그 자리 비드 폭 */
  lines?: { pos_mm: number; h_mm: number; gauge_mm: number; width_mm: number }[];
  mean_mm?: number;
  max_mm?: number;
  min_mm?: number;
  gauge_mean_mm?: number;
  /** 판이 휜 각도 (°) */
  warp_deg?: { left: number | null; right: number | null };
  /** 2단계 형상 (참고값, 엔진 0.8.0~): 부재 단차·각변형·토우 각도 */
  shape?: {
    lines: number;
    misalign_mm?: number;
    misalign_spread_mm?: number;
    distortion_deg?: number;
    lift_mm?: number;
    plate_w_mm?: number;
    toe_deg?: { left?: number; right?: number; left_worst?: number; right_worst?: number; worst?: number };
  };
};

/** 평판 필렛 레이저 단면 (서버 engine/fillet.py). 기준값은 모두 예시 */
export type FilletResult = {
  status: "ok" | "retake" | "error";
  /** retake 이유: 마커 2개를 못 찾음 · 레이저 선을 못 찾음 */
  reason?: "markers" | "lines" | "small" | "quality" | "error";
  /** 렌즈: 1배(main) · 초광각(ultrawide) · 모름 */
  lens?: "main" | "ultrawide" | "unknown";
  leg_flange?: number;
  leg_web?: number;
  leg_diff?: number;
  /** throat_method 이 "effective" 면 유효 목두께(볼록한 부분을 뺀 가장 짧은 거리), 없으면 예전 방식(45° 선) */
  throat?: number | null;
  throat_method?: "effective";
  /** 실제 목두께 (볼록한 부분까지, mm) */
  throat_actual?: number | null;
  throat_normal?: number;
  throat_short?: number | null;
  convex?: number;
  convex_limit?: number;
  width?: number;
  unequal?: boolean;
  concave?: boolean;
  convex_over?: boolean;
  lines?: number;
  criteria?: { unequal_mm: number; concave_mm: number; convex_base_mm: number; convex_k: number; convex_max_mm: number };
  /** 엔진 0.7.0~: 점수에 쓰는 요약 (줄마다 목두께 포함) */
  summary?: { leg_flange: number; leg_web: number; throat: number; throats: number[]; convex: number; width: number };
  /** 엔진 0.7.0~: 레이저 줄마다 값 (pos_mm = 비드 길이 방향 위치) */
  per_line?: { pos_mm: number; leg_flange: number; leg_web: number; throat: number }[];
  /** 엔진 0.7.0~: 대표 단면 (가로판 방향 x, 세로판 방향 y, mm, 모서리 = 0,0) */
  section?: { pts: [number, number][]; toe_flange: number; toe_web: number; /** 유효 목두께를 잰 비드 쪽 끝 (모서리에서 여기까지) */ throat_pt?: [number, number] };
};
export type FilletSizePart = {
  points: number; max: number; throat_mm: number; throat_actual_mm?: number | null; short_mm: number; over_mm: number; target_mm: number;
  spread_mm: number; lines: number | null; state: "short" | "over" | "ok";
};
export type FilletShapePart = {
  points: number; max: number; issues: ("unequal" | "concave" | "convex" | "throat_over")[];
  leg_diff_mm: number; unequal_mm: number; concave_mm: number; concave_limit_mm: number;
  convex_mm: number; convex_limit_mm: number; rule_set?: string | null;
};

/** 사진 지문 (같은 사진은 같은 결과). 교육생에게는 reused 만, 교사·행정·관리자에게는 모델·분석 버전도 */
export type Fingerprint = {
  reused: boolean;
  photo_hash?: string;
  vision_model?: string;
  analysis_version?: string;
  /** 다른 교육생이 먼저 올린 같은 사진 (교사·관리자에게만 옴) */
  same_photo?: { others: number; first_at?: string | null };
};

export type EngineResult = {
  status: Status;
  timing?: AnalyzeTiming;
  fingerprint?: Fingerprint;
  height?: LaserHeight;
  /** 이면 비드 요약 (참고값, 서버 back_bead.py): 좁아진 곳 = 용입 부족 의심, 못 찾음, 레이저 이면 높이 */
  back_check?: {
    status: "ok" | "narrow" | "not_found";
    width_mean_mm?: number | null;
    width_min_mm?: number | null;
    narrow?: { from_mm: number; to_mm: number; min_mm: number }[];
    narrow_limit_mm?: number;
    height_mean_mm?: number | null;
    height_max_mm?: number | null;
    height_min_mm?: number | null;
    height_status?: string;
  };
  /** 평판 필렛: 각장·목두께·오목·볼록 */
  fillet?: FilletResult;
  /** AI에 다시 물어본 기록: 마커 주변 잘라서(crop_retry) · 레이저 선 지우고(laser_retry). found = 그렇게 해서 비드를 찾음 */
  detections?: {
    crop_retry?: "found" | "not_found" | "failed" | null;
    laser_retry?: "found" | "not_found" | "failed" | null;
    /** 레이저 선이 마커를 덮어 선을 지우고 마커를 찾음 */
    marker_laser?: "found" | "not_found" | "failed" | null;
  };
  /** 마커를 못 찾았을 때 이유 힌트: laser_on_marker = 레이저가 마커 위를 지나감 */
  hint?: "laser_on_marker";
  warnings?: string[];
  photo_check?: PhotoCheck;
  outline_review?: OutlineReview;
  check_layout?: CheckLayout | null;
  bead?: {
    length_mm: number;
    width: {
      mean_mm: number;
      min_mm: number;
      max_mm: number;
      std_mm: number;
      min_pos_mm?: number;
      max_pos_mm?: number;
      end_trim_mm?: number;
      /** 검사 구간 (시작에서 거리 mm). 평판 = 양 끝 10mm 제외, 배관 = 꼭대기 양쪽 45° */
      zone_start_mm?: number;
      zone_end_mm?: number;
      /** 배관: 검사 구간 왼쪽 끝(45° 지점)에서 원둘레 거리 */
      min_pos_arc_mm?: number;
      max_pos_arc_mm?: number;
      /** [시작에서 거리 mm, 폭 mm] 1mm마다 (양 끝 구간 포함) */
      profile?: [number, number][];
    };
    straightness: {
      max_dev_mm: number;
      max_dev_pos_mm?: number;
      max_dev_pos_arc_mm?: number;
      /** 기준선: 평판 = 직선, 배관 = 곡선 */
      baseline?: "line" | "curve";
      /** [시작에서 거리 mm, 기준선 대비 이탈 mm] 1mm마다. 4단계 이전 결과에는 없음 */
      profile?: [number, number][];
    };
    /** 6-5 배관: 외경, 꼭대기 위치, 검사 구간 원둘레 길이 */
    pipe?: { od_mm: number; top_pos_mm: number; zone_arc_mm: number };
  };
  defects?: { type: string; length_mm: number | null; confidence: number; pos_along_bead_mm?: number | null; laser_check?: OverlapLaserCheck }[];
};

/** 이면(뒷면) 결과: 정면과 같은 분석. 이면 사진을 올린 기록에만 있다 */
export type BackSide = {
  status: Status;
  result: EngineResult | null;
  photo_url: string | null;
  check_url: string | null;
  width_mean_mm: number | null;
  straight_max_dev_mm: number | null;
  defect_count: number | null;
  score?: ScoreInfo | null;
  class_judgment?: ClassJudgment;
};

export type Submission = SubmissionSummary & {
  /** 이면 사진도 올렸으면 이면 결과 */
  back?: BackSide;
  /** 기록 주인. 교사 등이 학생 결과를 볼 때는 owner_name 도 온다 */
  user_id?: string;
  owner_name?: string | null;
  /** 이 사람이 AI 리포트를 새로 만들 수 있는지 (본인·담당 교사·관리자) */
  can_report?: boolean;
  owner_avatar_url?: string | null;
  owner_avatar_key?: string | null;
  score?: ScoreInfo | null;
  /** 평판 필렛인데 비드를 못 찾았을 때: 레이저로 잰 치수·형상 점수만 (총점·직진도·결함 없음) */
  laser_score?: { kind: "fillet"; laser_only: true; parts: { size?: FilletSizePart; shape?: FilletShapePart } } | null;
  /** 6-4b: 적용 중인 선급규정으로 본 예비판정 (없으면 카드 숨김) */
  class_judgment?: ClassJudgment;
  result: EngineResult | null;
  photo_url: string | null;
  check_url: string | null;
};

/** 실패 원인 코드. 화면 문구 끝에 함께 보여 줘서 원인을 구분한다. */
export class NetworkError extends Error {
  /** status = 서버 응답 번호(없으면 0), detail = 서버가 보낸 원인 (예: { code: "daily_limit", limit: 2 }) */
  constructor(
    public code: string,
    public status = 0,
    public detail: { code?: string; limit?: number; min?: number; wait?: number } | null = null,
  ) {
    super(code);
  }
}

/** 마지막 실패 원인 (예: "lessons: server 500"). '다시 시도' 화면 아래에 작게 보여 준다 */
let lastFail = "";
export const lastApiError = () => lastFail;

async function request<T>(path: string, init: RequestInit = {}, timeoutMs = 30000): Promise<T> {
  const step = path.split("?")[0].split("/")[1] || "api";
  const started = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  // 밖에서 끊을 수 있게 (보낼 사진함: 멈춘 전송 끊기)
  const outer = init.signal;
  const cancel = () => ctrl.abort();
  outer?.addEventListener("abort", cancel);
  let res: Response;
  try {
    const headers = { ...authHeaders(), ...((init.headers as Record<string, string>) ?? {}) };
    res = await fetch(`${API_URL}${path}`, { ...init, headers, signal: ctrl.signal });
  } catch (e) {
    if (outer?.aborted) throw new NetworkError(`${step}: cancelled`); // 일부러 끊음: 끊김으로 표시하지 않는다
    const err = e as Error;
    const secs = Math.round((Date.now() - started) / 1000);
    const msg = err?.message ?? String(e);
    const code =
      err?.name === "AbortError" || /cancel/i.test(msg)
        ? `${step}: timeout ${secs}s`
        : `${step}: network ${secs}s ${msg}`;
    console.warn(`[api] ${init.method ?? "GET"} ${API_URL}${path} 실패:`, code);
    lastFail = code;
    setOnline(false);
    throw new NetworkError(code);
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener("abort", cancel);
  }
  setOnline(true);
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    console.warn(`[api] ${path} 서버 오류 ${res.status}:`, body.slice(0, 300));
    let detail: { code?: string; limit?: number; min?: number; wait?: number } | null = null;
    try {
      const d = JSON.parse(body)?.detail;
      if (d && typeof d === "object") detail = d;
    } catch {
      // 본문이 JSON 이 아니면 무시
    }
    if (res.status === 401 && token && !path.startsWith("/auth/")) onUnauthorized?.();
    if (res.status === 426) onTooOld?.();
    lastFail = `${step}: server ${res.status}${detail?.code ? ` ${detail.code}` : ""}`;
    throw new NetworkError(`${step}: server ${res.status}`, res.status, detail);
  }
  return (await res.json()) as T;
}

/** 사진 올리기 화면 설정: 레이저 비드 높이를 켰는지, 기준 쇳조각 기본 두께 */
/** 분석에 걸린 시간 (기록의 result.timing). server = 서버 안 단계별 ms, 나머지는 앱이 잰 값 */
export type AnalyzeTiming = {
  server?: Record<string, number>;
  server_ms?: number;
  wake_ms?: number;
  upload_ms?: number;
  /** [분석 시작]부터 결과까지 */
  total_ms?: number;
  /** 보낼 사진함에 보관했다가 올라간 사진 */
  queued?: boolean;
};
/** 평소 걸리는 시간(초): 최근 분석의 가운데값. 아직 적게 쌓였으면 null */
export type UsualTime = { total_s: number; stages: Record<string, number>; n: number };
export type AnalyzeOptions = { height: { enabled: boolean; block_mm: number }; usual?: UsualTime | null };
/** 분석이 끝난 뒤 걸린 시간을 기록에 남긴다 (실패해도 분석 결과에는 영향 없음) */
export const saveTiming = (sid: string, body: { wake_ms: number; upload_ms: number; total_ms: number; queued?: boolean }) =>
  request<{ ok: boolean }>(`/submissions/${sid}/timing`, json("POST", body), 6000);
/** 단계 이름 → 초 (재지 못한 단계는 없음). 화면에 보이는 단계 순서대로 */
export function timingStages(tm: AnalyzeTiming | null | undefined): { stage: Stage; ms: number }[] {
  if (!tm) return [];
  const all: Record<string, number | undefined> = { wake: tm.wake_ms, upload: tm.upload_ms, ...(tm.server ?? {}) };
  return ALL_STAGES.filter((s) => typeof all[s] === "number").map((s) => ({ stage: s, ms: all[s] as number }));
}
export type AnalyzeTimeStat = { n: number; avg_ms: number; median_ms: number; max_ms: number };
export type AnalyzeTimeStats = {
  n: number;
  recent: number;
  total: AnalyzeTimeStat | null;
  stages: (AnalyzeTimeStat & { stage: Stage })[];
  slowest: Stage | null;
  slow: { id: string; created_at: string | null; total_ms: number; queued: boolean; stage: Stage | null; stage_ms: number | null }[];
  from?: string | null;
  to?: string | null;
  /** 같은 사진 결과 다시 쓰기 (ready = 서버에 지문 표가 있음, SQL step56) */
  reuse?: AnalysisReuse;
};
export type AnalysisReuse = {
  on: boolean;
  ready: boolean;
  vision_model: string;
  analysis_version: string;
  photos: number;
  hits: number;
  saved_calls: number;
};
/** 관리자: 같은 사진 결과 다시 쓰기 켜기/끄기 */
export const setAnalysisReuse = (on: boolean) => request<AnalysisReuse>("/admin/analysis-reuse", json("PUT", { on }), 15000);
/** 관리자: 최근 분석의 단계별 시간 */
export const getAnalyzeTimeStats = () => request<AnalyzeTimeStats>("/admin/analyze-time", {}, 30000);
export const getAnalyzeOptions = () => request<AnalyzeOptions>("/analyze/options", {}, 20000);

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 서버가 잠들어 있으면 깨운다 (무료 서버는 15분 쉬면 잠들고, 깨는 데 1분쯤 걸림). */
export async function wakeServer(signal?: AbortSignal): Promise<void> {
  await request<{ ok: boolean }>("/health", signal ? { signal } : {}, 120000);
}

/** 사진을 서버로 보내 분석한다.
 * 사진 업로드는 React Native 기본 XMLHttpRequest 로 보낸다. (SDK 58 의 fetch 는
 * { uri } 형태 파일을 FormData 에 담는 방식을 지원하지 않는다.) */
export async function analyzePhoto(
  uri: string,
  info: {
    process: string;
    position: string;
    material: string;
    work_type: "plate" | "pipe";
    pipe_od_mm?: string;
    /** 평가로 올리기 (평가 E1) */
    eval_id?: string;
    specimen_no?: string;
    /** 레이저 비드 높이: 기준 쇳조각 두께 (mm) */
    block_mm?: string;
    /** 평판 필렛: 사진 정보의 35mm 환산 초점거리 (초광각 렌즈 알아보기·카메라 값) */
    focal35?: string;
  },
  opts: {
    jobId?: string;
    onUploadProgress?: (ratio: number) => void;
    backUri?: string | null;
    /** 보낼 사진함에서 올림: 찍은 시각(ISO)을 같이 보낸다 (마감 뒤 도착한 평가 사진 인정, 분석 끝 알림) */
    queued?: { takenAt: string };
    /** 밖에서 끊기 (보낼 사진함: 멈춘 전송을 끊고 다시 보낼 때) */
    signal?: AbortSignal;
    /** 서버가 대답을 시작함 (사진은 다 올라가고 분석 중) */
    onSent?: () => void;
  } = {},
): Promise<Submission> {
  const form = new FormData();
  if (opts.jobId) form.append("job_id", opts.jobId);
  if (opts.queued) {
    form.append("queued", "1");
    form.append("taken_at", opts.queued.takenAt);
  }
  form.append("device_id", await getDeviceId());
  form.append("process", info.process);
  form.append("position", info.position);
  form.append("material", info.material);
  form.append("work_type", info.work_type);
  if (info.work_type === "pipe") form.append("pipe_od_mm", info.pipe_od_mm ?? "");
  if (info.block_mm) form.append("block_mm", info.block_mm);
  if (info.focal35) form.append("focal35", info.focal35);
  if (info.eval_id) {
    form.append("eval_id", info.eval_id);
    form.append("specimen_no", info.specimen_no ?? "");
  }
  const addPhoto = async (field: string, u: string) => {
    if (Platform.OS === "web") {
      const blob = await (await fetch(u)).blob();
      form.append(field, blob, `${field}.jpg`);
    } else {
      form.append(field, { uri: u, name: `${field}.jpg`, type: "image/jpeg" } as unknown as Blob);
    }
  };
  await addPhoto("photo", uri);
  // 이면(뒷면) 사진은 선택: 있으면 정면과 함께 보내 한 번에 분석한다
  if (opts.backUri) await addPhoto("back_photo", opts.backUri);
  const started = Date.now();
  const secs = () => Math.round((Date.now() - started) / 1000);
  return new Promise<Submission>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_URL}/analyze`);
    if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.timeout = opts.backUri ? 300000 : 180000;
    // 약한 와이파이: 올라가는 숫자가 1분 넘게 멈추면 기다리지 않고 끊김으로 본다 (보낼 사진함으로)
    let lastMove = Date.now();
    let sent = false;
    let stalled = false;
    let cancelled = false;
    if (opts.signal) {
      if (opts.signal.aborted) {
        reject(new NetworkError(`analyze: cancelled 0s`));
        return;
      }
      opts.signal.addEventListener("abort", () => {
        cancelled = true;
        // abort 이벤트가 안 와도 바로 끝나게 먼저 알린다
        reject(new NetworkError(`analyze: cancelled ${secs()}s`));
        try {
          xhr.abort();
        } catch {
          /* 이미 끝남 */
        }
      });
    }
    const watch = setInterval(() => {
      if (!sent && Date.now() - lastMove > STALL_MS) {
        stalled = true;
        xhr.abort();
      }
    }, 5000);
    const stop = () => clearInterval(watch);
    if (xhr.upload) {
      xhr.upload.onprogress = (e) => {
        lastMove = Date.now();
        if (e.lengthComputable && e.total > 0) {
          if (e.loaded >= e.total) sent = true;
          opts.onUploadProgress?.(e.loaded / e.total);
        }
      };
      xhr.upload.onload = () => {
        sent = true;
        opts.onSent?.();
      };
    }
    xhr.onreadystatechange = () => {
      if (xhr.readyState >= 2 && !sent) {
        sent = true; // 서버가 대답을 시작함 = 사진은 다 올라감 (분석 중)
        opts.onSent?.();
      }
    };
    xhr.onabort = () => {
      stop();
      if (!cancelled) setOnline(false);
      reject(new NetworkError(`analyze: ${cancelled ? "cancelled" : stalled ? "stalled" : "aborted"} ${secs()}s`));
    };
    xhr.onload = () => {
      stop();
      setOnline(true);
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText) as Submission);
        } catch {
          reject(new NetworkError(`analyze: bad response ${secs()}s`));
        }
      } else {
        console.warn(`[api] analyze 서버 오류 ${xhr.status}:`, xhr.responseText?.slice(0, 300));
        if (xhr.status === 401) onUnauthorized?.();
        let detail = "";
        let obj: { code?: string } | null = null;
        try {
          const d = JSON.parse(xhr.responseText)?.detail;
          if (d && typeof d === "object") obj = d; // 예: { code: "eval_no_tries" } (평가로 올리기)
          else detail = String(d ?? "");
        } catch {
          /* 본문이 JSON 이 아님 */
        }
        const tail = obj?.code ?? detail;
        reject(new NetworkError(`analyze: server ${xhr.status}${tail ? ` ${tail}` : ""}`, xhr.status, obj));
      }
    };
    xhr.onerror = () => {
      stop();
      console.warn("[api] analyze 연결 실패", secs(), "s");
      setOnline(false);
      reject(new NetworkError(`analyze: network ${secs()}s`));
    };
    xhr.ontimeout = () => {
      stop();
      reject(new NetworkError(`analyze: timeout ${secs()}s`));
    };
    xhr.send(form);
  });
}

/** 사진이 올라가다 이만큼 멈추면 끊긴 것으로 본다 */
const STALL_MS = 60000;

/** 인터넷이 안 돼서(또는 서버가 잠깐 못 받아서) 실패한 것인지: 그렇다면 "보낼 사진함"에 보관했다 다시 보낸다.
 * 서버가 분명한 이유(평가 마감·조건 다름 등)로 거절한 것은 false. */
export function isConnectionError(e: unknown): boolean {
  if (!(e instanceof NetworkError)) return false;
  if (e.status === 0) return !/bad response/.test(e.code);
  return e.status === 408 || e.status === 429 || e.status === 502 || e.status === 503 || e.status === 504 ||
    (e.status === 409 && e.detail?.code === "still_processing");
}

/** 분석 진행 단계 순서 (앱 표시용). wake·upload 는 앱이, 나머지는 서버가 알려 준다. */
export const STAGES = ["wake", "upload", "save_photo", "marker", "roboflow", "measure", "save_result"] as const;
/** 이면 사진도 올렸을 때: 정면 측정 다음에 '이면 분석' 단계가 들어간다 */
export const STAGES_WITH_BACK = ["wake", "upload", "save_photo", "marker", "roboflow", "measure", "back", "save_result"] as const;
/** 평판 필렛: 폭·결함 측정 다음에 '각장·목두께 측정'(레이저 단면) 단계가 들어간다 */
export const STAGES_FILLET = ["wake", "upload", "save_photo", "marker", "roboflow", "measure", "fillet", "save_result"] as const;
/** 화면에 보이는 모든 단계 (순서대로) */
export const ALL_STAGES = ["wake", "upload", "save_photo", "marker", "roboflow", "measure", "back", "fillet", "save_result"] as const;
export type Stage = (typeof ALL_STAGES)[number];

export function newJobId(): string {
  const hex = () => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, "0");
  return `job-${hex()}${hex()}-${hex()}${hex()}`;
}

/** 서버에 지금 진행 중인 단계를 묻는다 (실패하면 null). */
export async function getProgress(jobId: string): Promise<string | null> {
  return (await getProgressInfo(jobId)).stage;
}

/** 진행 단계 + 줄 서서 기다릴 때 앞에 있는 사진 수 (서버는 사진을 한 번에 한 장씩 분석한다, 2026-12-21). */
export async function getProgressInfo(jobId: string): Promise<{ stage: string | null; ahead: number | null }> {
  try {
    const r = await request<{ stage: string | null; ahead?: number | null }>(`/progress/${jobId}`, {}, 5000);
    return { stage: r.stage, ahead: typeof r.ahead === "number" ? r.ahead : null };
  } catch {
    return { stage: null, ahead: null };
  }
}

export async function listSubmissions(): Promise<SubmissionListItem[]> {
  return request<SubmissionListItem[]>(`/submissions`, {}, 90000);
}

export async function getSubmission(sid: string): Promise<Submission> {
  return request<Submission>(`/submissions/${sid}`, {}, 90000);
}

/** AI 리포트: 탭을 열면 부른다. 같은 사진·같은 언어로 만든 적이 있으면 서버가 저장된 것을 돌려준다.
 * 처음 만들 때는 서버가 깨어나는 시간 + AI 작성 시간이 걸려서 넉넉히 기다린다. */
export async function getReport(sid: string, lang: string): Promise<ReportResponse> {
  const device_id = await getDeviceId();
  return request<ReportResponse>(
    `/submissions/${sid}/report`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ device_id, lang }) },
    150000,
  );
}

/** "분석 중"이 이만큼 넘게 이어지면 분석이 중간에 멈춘 것으로 보고 "분석 실패, 다시 올려 주세요"로 보여 준다 (예시, 박사 승인 2026-12-15) */
export const STALE_PROCESSING_MS = 10 * 60000;
/** 분석이 끝나지 않고 멈춘 기록인지 (created_at = 기록이 생긴 시각) */
export function isStaleProcessing(s: Status, createdAt?: string | null): boolean {
  if (s !== "processing" || !createdAt) return false;
  const at = Date.parse(createdAt);
  return Number.isFinite(at) && Date.now() - at > STALE_PROCESSING_MS;
}

/** 상태 코드 → 번역 키 */
export function statusKey(s: Status, createdAt?: string | null): string {
  if (isStaleProcessing(s, createdAt)) return "status_stale";
  if (s === "processing") return "status_processing";
  if (s === "marker_not_found" || s === "no_bead" || s === "roboflow_failed") return `status_${s}`;
  return "status_error";
}

// ---- 6-1단계: 계정 ----

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

/** 로그인·가입은 서버가 잠들어 있으면 깨는 데 1분쯤 걸려서 넉넉히 기다린다. */
const AUTH_TIMEOUT = 120000;

export async function listCourses(): Promise<Course[]> {
  return request<Course[]>("/courses", {}, AUTH_TIMEOUT);
}

export async function login(login_id: string, password: string): Promise<{ token: string; user: Me }> {
  const device_id = await getDeviceId();
  return request("/auth/login", json("POST", { login_id, password, device_id }), AUTH_TIMEOUT);
}

export async function signup(form: {
  login_id: string;
  password: string;
  name: string;
  role: Exclude<Role, "admin">;
  email: string | null;
  course_ids: string[];
  avatar_b64?: string | null;
  consent?: ConsentForm | null;
}): Promise<AuthResult> {
  const device_id = await getDeviceId();
  return request("/auth/signup", json("POST", { ...form, device_id }), AUTH_TIMEOUT);
}

export async function getSignupPhotoRule(): Promise<{ avatar_required: boolean }> {
  return request("/auth/signup-rules", {}, AUTH_TIMEOUT);
}

/** 프로필 사진 올리기·바꾸기 (줄인 JPEG 파일) */
export async function uploadAvatar(uri: string): Promise<Me> {
  const form = new FormData();
  if (Platform.OS === "web") {
    const blob = await (await fetch(uri)).blob();
    form.append("photo", blob, "avatar.jpg");
  } else {
    form.append("photo", { uri, name: "avatar.jpg", type: "image/jpeg" } as unknown as Blob);
  }
  return new Promise<Me>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_URL}/me/avatar`);
    if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.timeout = 90000;
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText) as Me);
        } catch {
          reject(new NetworkError("avatar: bad response"));
        }
        return;
      }
      if (xhr.status === 401) onUnauthorized?.();
      let detail: { code?: string } | null = null;
      try {
        const d = JSON.parse(xhr.responseText)?.detail;
        if (d && typeof d === "object") detail = d;
      } catch {
        /* 본문이 JSON 이 아님 */
      }
      reject(new NetworkError(`avatar: server ${xhr.status}`, xhr.status, detail));
    };
    xhr.onerror = () => reject(new NetworkError("avatar: network"));
    xhr.ontimeout = () => reject(new NetworkError("avatar: timeout"));
    xhr.send(form);
  });
}

export async function getMe(): Promise<Me> {
  return request<Me>("/me", {}, AUTH_TIMEOUT);
}

/** 지금 휴대폰에 저장된 로그인 토큰 (로그아웃할 때 뒤에서 서버를 정리하려고 미리 받아 둔다) */
export function currentToken(): string | null {
  return token;
}

/**
 * 로그아웃 뒤 서버 정리 (박사 2026-12-10: 로그아웃이 느리고 화면 변화가 없음).
 * 휴대폰에서는 이미 로그아웃된 뒤에 뒤에서 부른다. 이 휴대폰 알림 주소 지우기 → 서버 로그인 끊기.
 * 다른 사람이 이미 다시 로그인했을 수 있으므로 401이 와도 "다시 로그인" 처리를 하지 않는다(그냥 끝난 것으로 본다).
 * 서버에 닿았으면 true, 못 닿았으면(잠듦·인터넷 끊김) false → 나중에 다시 한다.
 */
export async function cleanupAfterLogout(authToken: string, pushToken: string | null, timeoutMs = 20000): Promise<boolean> {
  const call = async (path: string, body?: unknown) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const headers: Record<string, string> = { Authorization: `Bearer ${authToken}` };
      if (APP_BUILD) headers["X-App-Build"] = String(APP_BUILD);
      if (body) headers["Content-Type"] = "application/json";
      const res = await fetch(`${API_URL}${path}`, { method: "POST", headers, body: body ? JSON.stringify(body) : undefined, signal: ctrl.signal });
      return res.ok || res.status === 401 || res.status === 400; // 401 = 이미 끊긴 로그인
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  };
  if (pushToken && !(await call("/push/token/remove", { token: pushToken }))) return false;
  return call("/auth/logout");
}

export async function changePassword(current: string, next: string): Promise<Me> {
  return request<Me>("/me/password", json("POST", { current, new: next }), AUTH_TIMEOUT);
}

export async function updateEmail(email: string | null): Promise<Me> {
  return request<Me>("/me", json("PATCH", { email }), AUTH_TIMEOUT);
}

export async function findId(email: string, lang: string): Promise<void> {
  await request("/auth/find-id", json("POST", { email, lang }), AUTH_TIMEOUT);
}

export async function sendResetCode(login_id: string, lang: string): Promise<{ email: string }> {
  return request("/auth/forgot", json("POST", { login_id, lang }), AUTH_TIMEOUT);
}

export async function resetPassword(
  login_id: string,
  code: string,
  new_password: string,
): Promise<{ token: string; user: Me }> {
  const device_id = await getDeviceId();
  return request("/auth/reset", json("POST", { login_id, code, new_password, device_id }), AUTH_TIMEOUT);
}

/** 로그인 전에 이 휴대폰으로 분석한 기록 수 */
export async function countDeviceRecords(): Promise<number> {
  const id = encodeURIComponent(await getDeviceId());
  const r = await request<{ count: number }>(`/me/device-records?device_id=${id}`, {}, AUTH_TIMEOUT);
  return r.count;
}

export async function claimDeviceRecords(): Promise<number> {
  const device_id = await getDeviceId();
  const r = await request<{ moved: number }>("/me/claim-device", json("POST", { device_id }), AUTH_TIMEOUT);
  return r.moved;
}

export async function deleteAccount(password: string): Promise<void> {
  await request("/me/delete", json("POST", { password }), AUTH_TIMEOUT);
}

// ---- 개인정보처리방침·이용 동의 (새 기능 2번) ----

/** 동의 화면에서 보내는 값. version 은 서버가 정한 판 (CONSENT_VERSION) */
export type ConsentForm = { version: string; age14: boolean; terms: boolean; privacy: boolean; ai_training: boolean; lang: string };
/** 지금 판 (server/accounts.py CONSENT_VERSION 과 같게, src/legal/*.json 과 함께 바꾼다) */
export const CONSENT_VERSION = "2026-12-06";

export async function giveConsent(form: ConsentForm): Promise<Me> {
  return request<Me>("/me/consent", json("POST", form), AUTH_TIMEOUT);
}

export async function setAiTraining(on: boolean): Promise<Me> {
  return request<Me>("/me/ai-training", json("PUT", { on }), AUTH_TIMEOUT);
}

export type ConsentHistory = {
  version: string | null;
  consented_at: string | null;
  required: string;
  ai_training: boolean | null;
  history: { version: string; items: Record<string, boolean>; lang: string | null; created_at: string }[];
};
export async function getMyConsent(): Promise<ConsentHistory> {
  return request<ConsentHistory>("/me/consent", {}, AUTH_TIMEOUT);
}

/** 내 정보 내려받기: 10분짜리 주소를 받아 브라우저로 연다 */
export async function myExportLink(): Promise<{ path: string }> {
  return request("/me/export-link", { method: "POST" }, AUTH_TIMEOUT);
}

export type AdminPrivacy = {
  ready: boolean;
  version: string;
  total?: number;
  done?: number;
  todo_count?: number;
  todo?: { id: string; name: string; role: Role }[];
  ai_on?: number;
  ai_off?: number;
  purge_days?: number;
  warn_days?: number;
  purge_soon?: { id: string; name: string; delete_on: string }[];
};
export async function getAdminPrivacy(): Promise<AdminPrivacy> {
  return request<AdminPrivacy>("/admin/privacy", {}, AUTH_TIMEOUT);
}
/** AI 학습 사진 사용에 동의하지 않은 사람 (관리자 보기 전용). how: signup = 동의할 때 안 함, later = 나중에 설정에서 끔 */
export type AiOffPerson = { id: string; name: string; role: Role; courses: string[]; at: string | null; how: "signup" | "later" };
export async function getAdminAiOff(): Promise<{ ready: boolean; count?: number; people: AiOffPerson[]; digest_time?: string }> {
  return request("/admin/privacy/ai-off", {}, AUTH_TIMEOUT);
}

/** 서버 오류 → 화면 문구 키 (auth_err_...) 와 값 */
export function authErrorKey(e: unknown): { key: string; values: { min?: number; minutes?: number } } {
  if (e instanceof NetworkError && e.detail?.code) {
    const wait = Number(e.detail.wait) || 0;
    return { key: `auth_err_${e.detail.code}`, values: { min: e.detail.min, minutes: Math.max(1, Math.ceil(wait / 60)) } };
  }
  return { key: "error_network", values: {} };
}

// ---- 6-2단계: 과정·회원 관리, 보드 ----

export type CourseRole = "homeroom" | "assistant";
export type CourseTeacher = { id: string; name: string; course_role: CourseRole | null };
export type ManagedCourse = {
  id: string;
  name: string;
  active: boolean;
  teachers: CourseTeacher[];
  student_count: number;
};
export type Member = {
  id: string;
  login_id: string;
  name: string;
  role: Exclude<Role, "admin">;
  status: "active" | "pending" | "disabled" | "graduated";
  email: string | null;
  permissions: { manage_courses: boolean; manage_members: boolean; manage_feedback?: boolean };
  courses: (Course & { course_role: CourseRole | null })[];
  created_at: string;
  last_login_at: string | null;
};
/** 사람 기록 화면 머리글. 담당 교사·관리자가 아니면 이름·역할·과정만 온다 */
export type StudentInfo = Pick<Member, "id" | "name" | "role" | "courses"> &
  Partial<Omit<Member, "id" | "name" | "role" | "courses">> & { can_care: boolean; can_edit: boolean } & AvatarFields;
export type Trend = "up" | "down" | "flat";
export type CourseCard = {
  id: string;
  name: string;
  teachers: CourseTeacher[];
  student_count: number;
  pending_count: number;
  weekly_submissions: number;
  scored_count?: number;
  avg_score: number | null;
};
export type StudentCard = {
  id: string;
  name: string;
  login_id: string;
  status: "active" | "pending" | "disabled" | "graduated";
  total: number;
  week_count: number;
  last_score: number | null;
  avg_score: number | null;
  trend: Trend;
  frequent_defect: string | null;
  last_at: string | null;
} & AvatarFields;
export type CourseBoard = {
  course: { id: string; name: string; active: boolean };
  teachers: CourseTeacher[];
  students: StudentCard[];
  summary: { student_count: number; weekly_submissions: number; avg_score: number | null };
  can_care: boolean;
};

const BOARD_TIMEOUT = 90000;

export const listManagedCourses = () => request<ManagedCourse[]>("/manage/courses", {}, BOARD_TIMEOUT);
export const addCourse = (name: string) => request<ManagedCourse>("/manage/courses", json("POST", { name }), BOARD_TIMEOUT);
export const updateCourse = (id: string, fields: { name?: string; active?: boolean }) =>
  request<ManagedCourse>(`/manage/courses/${id}`, json("PATCH", fields), BOARD_TIMEOUT);
export const setCourseTeachers = (id: string, teachers: { user_id: string; course_role: CourseRole }[]) =>
  request<{ ok: boolean }>(`/manage/courses/${id}/teachers`, json("PUT", { teachers }), BOARD_TIMEOUT);

export const listMembers = () => request<Member[]>("/manage/members", {}, BOARD_TIMEOUT);
export const getMember = (id: string) => request<Member>(`/manage/members/${id}`, {}, BOARD_TIMEOUT);
export const approveMember = (id: string) => request<Member>(`/manage/members/${id}/approve`, { method: "POST" }, BOARD_TIMEOUT);
export const resetMemberPassword = (id: string) =>
  request<{ ok: boolean; password: string }>(`/manage/members/${id}/reset-password`, { method: "POST" }, BOARD_TIMEOUT);
export const updateMember = (
  id: string,
  fields: {
    role?: Member["role"];
    course_ids?: string[];
    status?: "active" | "disabled";
    permissions?: Member["permissions"];
  },
) => request<Member>(`/manage/members/${id}`, json("PATCH", fields), BOARD_TIMEOUT);

export type SignupRules = { student_approval: boolean; staff_approval: boolean; avatar_required: boolean };
export const getSignupRules = () => request<SignupRules>("/manage/settings/signup", {}, BOARD_TIMEOUT);
export const saveSignupRules = (v: SignupRules) =>
  request<SignupRules>("/manage/settings/signup", json("PUT", v), BOARD_TIMEOUT);

export const listCourseCards = () => request<CourseCard[]>("/boards/courses", {}, BOARD_TIMEOUT);
export const getCourseBoard = (id: string) => request<CourseBoard>(`/boards/courses/${id}`, {}, BOARD_TIMEOUT);

/** 교사 홈 "오늘 우리 반" (디자인 7단계): 교사 보드 값 + 챙길 것 + 도움이 필요한 교육생 */
export type BriefStudent = { id: string; name: string } & AvatarFields;
export type HelpReason = { code: "low_score" | "score_down" | "no_photo" | "daily_missed" | "absent_often"; n: number | null };
export type CourseToday = CourseBoard & {
  counts: { pending: number; daily_left: number; no_photo_week: number };
  lists: {
    pending: BriefStudent[];
    daily_left: (BriefStudent & { done: number; total: number })[];
    no_photo_week: BriefStudent[];
  };
  help: (BriefStudent & { last_score: number | null; trend: Trend; reasons: HelpReason[] })[];
  daily: { count: number; finished: number };
  pass_score: number;
  attendance?: AttendToday;
  safety?: SafetyToday;
};
export const getCourseToday = (id: string) => request<CourseToday>(`/boards/courses/${id}/today`, {}, BOARD_TIMEOUT);
export const getStudentInfo = (id: string) => request<StudentInfo>(`/students/${id}`, {}, BOARD_TIMEOUT);
export const listStudentSubmissions = (id: string) =>
  request<SubmissionListItem[]>(`/students/${id}/submissions`, {}, BOARD_TIMEOUT);

/** 행정 관리자 추가 권한 확인 (시스템관리자는 모두 가능) */
export function canManage(user: Me | null, what: "manage_courses" | "manage_members" | "manage_feedback"): boolean {
  if (!user) return false;
  return user.role === "admin" || (user.role === "staff" && !!user.permissions?.[what]);
}

// ---- 6-3: 갤러리·반응·댓글·알림·랭킹 ----

export const EMOJIS = ["heart", "thumbs", "check", "smile", "wow", "sad"] as const;
export type Emoji = (typeof EMOJIS)[number];
export const EMOJI_CHAR: Record<Emoji, string> = { heart: "❤️", thumbs: "👍", check: "✅", smile: "😄", wow: "😮", sad: "😢" };

export type GalleryItem = {
  id: string;
  user_id: string;
  name: string | null;
  role: Role | null;
  courses: string[];
  process: string | null;
  position: string | null;
  material: string | null;
  work_type?: "plate" | "pipe";
  pipe_od_mm?: number | null;
  created_at: string;
  score: number | null;
  verdict: string | null;
  photo_url: string | null;
  /** 사진 파일 경로: 캐시 열쇠 (주소의 서명은 매번 달라도 같은 사진이면 다시 받지 않음) */
  photo_key?: string | null;
  reactions: Partial<Record<Emoji, number>>;
  my_reaction: Emoji | null;
  comment_count: number;
} & AvatarFields;

export function getGallery(q: { course?: string; process?: string; position?: string; before?: string; work_type?: string }) {
  const p = new URLSearchParams();
  Object.entries(q).forEach(([k, v]) => v && p.set(k, v));
  return request<{ items: GalleryItem[]; more: boolean; next?: string | null }>(`/gallery?${p.toString()}`, {}, BOARD_TIMEOUT);
}

export type CommentItem = {
  id: string;
  parent_id: string | null;
  user_id: string;
  name: string | null;
  role: Role | null;
  body: string;
  created_at: string;
  can_delete: boolean;
} & AvatarFields;
export type Social = {
  reactions: Partial<Record<Emoji, number>>;
  my_reaction: Emoji | null;
  comments: CommentItem[];
  hidden: boolean;
  can_moderate: boolean;
};

export const getSocial = (sid: string) => request<Social>(`/submissions/${sid}/social`, {}, BOARD_TIMEOUT);
export const setReaction = (sid: string, emoji: Emoji | null) =>
  request<Pick<Social, "reactions" | "my_reaction">>(`/submissions/${sid}/reaction`, json("PUT", { emoji }), BOARD_TIMEOUT);
export const addComment = (sid: string, body: string, parent_id?: string | null) =>
  request<CommentItem>(`/submissions/${sid}/comments`, json("POST", { body, parent_id: parent_id ?? null }), BOARD_TIMEOUT);
export const deleteComment = (cid: string) => request<{ ok: boolean }>(`/comments/${cid}`, { method: "DELETE" }, BOARD_TIMEOUT);
export const setHidden = (sid: string, hidden: boolean) =>
  request<{ ok: boolean; hidden: boolean }>(`/submissions/${sid}/hide`, json("POST", { hidden }), BOARD_TIMEOUT);

export type NotificationItem = {
  id: string;
  kind: "comment" | "reply";
  submission_id: string | null;
  actor_name: string | null;
  body: string;
  process: string | null;
  position: string | null;
  created_at: string;
  read: boolean;
} & AvatarFields;
export const listNotifications = () => request<NotificationItem[]>("/notifications", {}, BOARD_TIMEOUT);
export const unreadCount = () => request<{ count: number }>("/notifications/unread", {}, 20000);
export const markNotificationsRead = (ids?: string[]) =>
  request<{ ok: boolean }>("/notifications/read", json("POST", { ids: ids ?? null }), BOARD_TIMEOUT);

export type RankPeriod = "day" | "week" | "month" | "all";
export type RankRow = {
  rank: number;
  user_id: string;
  name: string;
  courses: string[];
  score: number;
  verdict: string;
  submission_id: string;
  created_at: string;
  process?: string | null;
  position?: string | null;
  work_type?: "plate" | "pipe";
} & AvatarFields &
  BeadFields;
/** process·position·work_type 이 "" 이면 전체 */
export function getRanking(q: { process: string; position: string; period: RankPeriod; course: string; work_type: string }) {
  const p = new URLSearchParams();
  Object.entries(q).forEach(([k, v]) => v && p.set(k, v));
  return request<{ rows: RankRow[]; me: RankRow | null; total: number }>(`/ranking?${p.toString()}`, {}, BOARD_TIMEOUT);
}

// ---- 6-4: 시스템관리자 설정·학습용 사진 받기 ----

export type ScoreRule = { points: number; full_mm: number; zero_mm: number };
/** 오버랩을 레이저 토우로 한 번 더 확인한 결과 (서버 엔진 0.8.0~) */
export type OverlapLaserCheck = {
  status: "confirmed" | "not_confirmed" | "no_line" | "no_laser";
  side?: "left" | "right";
  deg?: number;
  step_mm?: number | null;
  pos_mm?: number;
};

export type AdminSettings = {
  pass_score: number;
  width: ScoreRule;
  straight: ScoreRule;
  defects: { points: number; porosity: number; undercut: number; overlap: number; spatter: number; other: number };
  crack_fail: boolean;
  fail_score_cap: number;
  report_daily_limit: number;
  /** 웰디(AI 학습 보조) 교육생 하루 질문 수 */
  tutor_daily_limit?: number;
  /** 윤곽 2차 검토: 끔 / 교사·관리자만 보임 / 모두 보임 */
  outline_review?: OutlineMode;
  /** 이론 시험 서술형 AI 예비 채점 켜기 (비용 발생, 기본 끔) */
  exam_ai_mark?: boolean;
  password_min_length: number;
  reset_password?: string; // 예전 서버 호환 (이제 안 씀)
  updated_at?: string | null;
  updated_by?: string | null;
  /** 과정 종합 평가표 AI 최종 의견 (비용, 기본 끔) */
  final_ai?: boolean;
  exam_translate?: boolean;
  /** 비드 높이 (레이저): 켜기, 배점, 기준 쇳조각 기본 두께, 허용 높이 = a + b × 비드 폭 (최대 max) */
  height?: { enabled: boolean; points: number; block_mm: number; limit_a: number; limit_b: number; limit_max: number };
  fillet?: { plate_mm: number; target_throat_mm: number; short_mm: number; over_mm: number; unequal_mm: number; concave_mm: number };
  /** 오버랩 레이저 확인 (기준값은 예시) */
  overlap_check?: { enabled: boolean; toe_deg: number; step_mm: number; drop_unconfirmed: boolean };
};
export type OutlineMode = "off" | "staff" | "all";
export const getAdminSettings = () => request<AdminSettings>("/admin/settings", {}, BOARD_TIMEOUT);
export const saveAdminSettings = (v: AdminSettings) => request<AdminSettings>("/admin/settings", json("PUT", v), BOARD_TIMEOUT);

export type ExportRange = "all" | "period" | "new";
export type ExportQuery = {
  range: ExportRange;
  date_from?: string;
  date_to?: string;
  process: string;
  position: string;
  course: string;
  work_type: string;
  /** 윤곽 확인 필요(AI 검토)로 표시된 사진만 */
  outline_check?: boolean;
};
export type ExportPart = { index: number; first: number; last: number; date_from: string; date_to: string; path: string };
export type ExportSummary = { total: number; labeled: number; parts: ExportPart[]; expires_at: number; last_export_at: string | null };
export const trainingExport = (q: ExportQuery) =>
  request<ExportSummary>("/admin/training-export", json("POST", q), BOARD_TIMEOUT);

// ---- 6-4b: 선급규정 ----

export const RULE_KEYS = ["crack", "porosity", "undercut", "overlap", "spatter", "width_variation", "straightness"] as const;
export type RuleKey = (typeof RULE_KEYS)[number];
/** 규정의 어디에서 나온 기준인지 (쪽·표 번호·원문) */
export type RuleSource = { page: number | null; ref: string; quote: string } | null;
export type RuleItem = {
  /** 이 항목을 판정할지 */
  check: boolean;
  /** 결함 항목: false 면 1개라도 있으면 불합격 */
  allowed?: boolean;
  max_diameter_mm?: number | null;
  max_count?: number | null;
  per_length_mm?: number | null;
  max_length_mm?: number | null;
  /** 언더컷 허용 깊이: 사진으로 못 재서, 보이면 '확인 필요' (교사가 깊이 확인) */
  max_depth_mm?: number | null;
  /** 폭 변화·직진도 한계 */
  max_mm?: number | null;
  source: RuleSource;
  note: string;
};
export type Joint = "" | "butt" | "fillet";
/** h ≤ base + coef × 비드 폭, 최대 cap (덧살·볼록 높이처럼 폭으로 계산되는 허용치) */
export type RuleFormula = { base: number; coef: number; cap: number | null };
export type ManualRule = {
  name: string;
  rule: string;
  source: RuleSource;
  /** 맞대기만 / 필릿만 / 공통("") */
  joint?: Joint;
  formula?: RuleFormula | null;
  /** 결과 화면: 이 비드 폭으로 계산한 허용치 */
  limit_mm?: number;
  basis_mm?: number;
};
export const NEXT_TEST_KINDS = ["plate_butt", "plate_fillet", "pipe_butt", "pipe_fillet"] as const;
export type RuleOptions = {
  /** 평판 검사 범위: 가운데 몇 mm (비우면 양 끝 10mm만 빼고 전체) */
  plate_zone_mm: number | null;
  /** 균열은 양 끝 10mm 도 본다 (크레이터 균열) */
  crack_ends: boolean;
  /** 육안검사 다음 시험 안내 (시편 종류별) */
  next_tests: Record<(typeof NEXT_TEST_KINDS)[number], string>;
};
export type RuleFile = { name: string; type: string; pages: number; url?: string | null };
export type RuleSet = {
  id: string;
  name: string;
  society: string;
  notes: string;
  active: boolean;
  created_at: string;
  updated_at: string | null;
  updated_by?: string | null;
  items: Record<RuleKey, RuleItem>;
  manual: ManualRule[];
  options: RuleOptions;
  files: RuleFile[];
};
export type RuleSetSummary = Pick<RuleSet, "id" | "name" | "society" | "active" | "updated_at"> & {
  files: number;
  checked: number;
  manual: number;
};
export type ClassJudgmentItem = {
  key: RuleKey;
  check: "none" | "max_diameter" | "count" | "max_length" | "allowed" | "max" | "depth";
  /** null = 확인 필요 (교사가 깊이 확인) */
  ok: boolean | null;
  /** 균열: 양 끝까지 봤음 */
  ends?: boolean;
  measured: number;
  limit: number | null;
  unit: "mm" | "count";
  /** 개수 기준이 적용되는 길이 (예: 100mm 당 2개) */
  per_mm?: number | null;
  source: RuleSource;
  note: string;
};
/** 결과 화면 '선급 예비판정' (적용 중인 규정이 있을 때만 온다) */
export type ClassJudgment = {
  set_id: string;
  name: string;
  society: string;
  verdict: "pass" | "fail" | "review" | null;
  items: ClassJudgmentItem[];
  manual: ManualRule[];
  joint?: "butt" | "fillet" | null;
  /** 평판 가운데 검사 범위 (시작에서 mm) */
  zone?: { start_mm: number; end_mm: number; length_mm: number } | null;
  /** 배관: 사진에 보이는 부분만 봄 */
  pipe_partial?: boolean;
  next_test?: string;
};

export const listRules = () => request<{ items: RuleSetSummary[]; model: string }>("/admin/rules", {}, BOARD_TIMEOUT);
export const getRule = (id: string) => request<RuleSet>(`/admin/rules/${id}`, {}, BOARD_TIMEOUT);
export const createRule = (name: string) => request<RuleSet>("/admin/rules", json("POST", { name }), BOARD_TIMEOUT);
export const saveRule = (id: string, v: Pick<RuleSet, "name" | "society" | "notes" | "items" | "manual" | "options">) =>
  request<RuleSet>(`/admin/rules/${id}`, json("PUT", v), BOARD_TIMEOUT);
export const activateRule = (id: string, active: boolean) =>
  request<{ ok: boolean; active: boolean }>(`/admin/rules/${id}/activate`, json("POST", { active }), BOARD_TIMEOUT);
export const deleteRule = (id: string) => request<{ ok: boolean }>(`/admin/rules/${id}`, { method: "DELETE" }, BOARD_TIMEOUT);

/** 고른 규정 파일 (PDF·사진). 웹은 file, 휴대폰은 uri */
export type PickedFile = { uri: string; name: string; mimeType?: string | null; file?: Blob | null };

/** 규정 파일을 올리면 AI가 읽고 초안 세트를 만든다 (1~3분 걸림) */
export async function extractRule(files: PickedFile[], name: string): Promise<RuleSet> {
  const form = new FormData();
  form.append("name", name);
  for (const f of files) {
    const type = f.mimeType || (/\.pdf$/i.test(f.name) ? "application/pdf" : "image/jpeg");
    if (Platform.OS === "web") {
      const blob = f.file ?? (await (await fetch(f.uri)).blob());
      form.append("files", blob, f.name);
    } else {
      form.append("files", { uri: f.uri, name: f.name, type } as unknown as Blob);
    }
  }
  return new Promise<RuleSet>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_URL}/admin/rules/extract`);
    if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.timeout = 300000;
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText) as RuleSet);
        } catch {
          reject(new NetworkError("rules: bad response"));
        }
        return;
      }
      if (xhr.status === 401) onUnauthorized?.();
      let detail: { code?: string; limit?: number; min?: number } | null = null;
      try {
        const d = JSON.parse(xhr.responseText)?.detail;
        if (d && typeof d === "object") detail = d;
      } catch {
        /* 본문이 JSON 이 아님 */
      }
      reject(new NetworkError(`rules: server ${xhr.status}`, xhr.status, detail));
    };
    xhr.onerror = () => reject(new NetworkError("rules: network"));
    xhr.ontimeout = () => reject(new NetworkError("rules: timeout"));
    xhr.send(form);
  });
}

// ---- T1(이론): 교재 ----

/** 목차 (쪽 = 책에 인쇄된 번호, pdf_page = 앱에서 여는 쪽) */
export type TocSection = { title: string; page: number | null; pdf_page?: number | null };
export type TocChapter = {
  title: string;
  page: number | null;
  sections: TocSection[];
  pdf_page?: number | null;
  end_pdf_page?: number | null;
  /** 이 장에서 다 본 쪽 / 전체 쪽 */
  done?: number;
  total?: number;
};
export type TocPart = {
  title: string;
  page: number | null;
  chapters: TocChapter[];
  pdf_page?: number | null;
  end_pdf_page?: number | null;
  done?: number;
  total?: number;
};
export type TextbookInfo = { id: string; title: string; pages: number; page_offset: number };
/** 볼 수 있는 교재 (과정별 교재: 여러 권이면 위에서 바꿔 봄) */
export type BookBrief = { id: string; title: string; is_current: boolean };
export type MyTextbook =
  | { book: null; books?: BookBrief[] }
  | {
      book: TextbookInfo;
      books?: BookBrief[];
      can_view: boolean;
      last_page: number | null;
      done_count: number;
      /** 다 본 쪽 (PDF 쪽 번호) */
      done_pages: number[];
      toc: TocPart[];
    };
export type TextbookPage = { page: number; url: string | null; key: string; width: number; height: number };

export const getMyTextbook = (bookId?: string) =>
  request<MyTextbook>(bookId ? `/textbook?book_id=${encodeURIComponent(bookId)}` : "/textbook", {}, BOARD_TIMEOUT);
export const getTextbookPages = (bookId: string, start: number, end: number) =>
  request<{ items: TextbookPage[] }>(`/textbook/pages?book_id=${bookId}&start=${start}&end=${end}`, {}, BOARD_TIMEOUT);
/** 다 본 쪽(넘긴 쪽)과 마지막으로 보던 쪽 */
let progressSaving: Promise<unknown> = Promise.resolve();
export const saveTextbookProgress = (bookId: string, done: number[], last: number | null) => {
  const p = request<{ ok: boolean }>("/textbook/progress", json("POST", { book_id: bookId, done, last }), BOARD_TIMEOUT);
  progressSaving = Promise.all([progressSaving, p.catch(() => null)]);
  return p;
};
/** 진도 저장이 끝난 뒤에 내 교재 정보를 받는다 (교재 보기에서 막 돌아왔을 때 진도가 늦게 보이지 않게) */
export const getMyTextbookAfterSave = async (bookId?: string) => {
  await progressSaving;
  return getMyTextbook(bookId);
};
/** 과정별 교재: picked 가 비면 ★ 기본 교재를 씀 */
export type CourseBooks = { picked: string[]; books: BookBrief[] };
export const getCourseBooks = (courseId: string) => request<CourseBooks>(`/manage/courses/${courseId}/textbooks`, {}, BOARD_TIMEOUT);
export const saveCourseBooks = (courseId: string, bookIds: string[]) =>
  request<CourseBooks>(`/manage/courses/${courseId}/textbooks`, json("PUT", { book_ids: bookIds }), BOARD_TIMEOUT);

export type AdminTextbook = {
  id: string;
  title: string;
  pages: number;
  processed: number;
  status: "processing" | "ready" | "failed";
  error: string;
  page_offset: number;
  toc_pages: string;
  is_current: boolean;
  show_students: boolean;
  use_for_ai: boolean;
  toc: TocPart[];
  /** 지금 서버에서 나누는 중 (false 인데 processing 이면 멈춘 것 → 같은 PDF 로 이어서) */
  running: boolean;
  /** 예전 화질(1100px) 쪽이 남아 있음 (교재 하나 볼 때만 옴) */
  low_quality?: boolean;
  created_at: string;
  updated_at: string;
};
export type SaveTextbook = Partial<
  Pick<AdminTextbook, "title" | "page_offset" | "toc_pages" | "toc" | "is_current" | "show_students" | "use_for_ai">
>;

export const listTextbooks = () => request<{ items: AdminTextbook[]; ai_model: string }>("/admin/textbooks", {}, BOARD_TIMEOUT);
export const getTextbook = (id: string) => request<AdminTextbook>(`/admin/textbooks/${id}`, {}, BOARD_TIMEOUT);
export const saveTextbook = (id: string, v: SaveTextbook) =>
  request<AdminTextbook>(`/admin/textbooks/${id}`, json("PUT", v), BOARD_TIMEOUT);
export const aiTextbookToc = (id: string, pages: string) =>
  request<AdminTextbook>(`/admin/textbooks/${id}/toc/ai`, json("POST", { pages }), 300000);
export const deleteTextbook = (id: string) => request<{ ok: boolean }>(`/admin/textbooks/${id}`, { method: "DELETE" }, BOARD_TIMEOUT);

/** 교재 PDF 올리기 (수십 MB라 오래 걸림). onProgress(0~1) = 올라간 비율. bookId 를 주면 멈춘 교재 이어서 */
export async function uploadTextbook(
  f: PickedFile,
  title: string,
  bookId: string | null,
  onProgress: (ratio: number) => void,
): Promise<AdminTextbook> {
  const form = new FormData();
  form.append("title", title);
  if (bookId) form.append("book_id", bookId);
  if (Platform.OS === "web") {
    const blob = f.file ?? (await (await fetch(f.uri)).blob());
    form.append("file", blob, f.name);
  } else {
    form.append("file", { uri: f.uri, name: f.name || "textbook.pdf", type: "application/pdf" } as unknown as Blob);
  }
  return new Promise<AdminTextbook>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_URL}/admin/textbooks/upload`);
    if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.timeout = 30 * 60 * 1000;
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText) as AdminTextbook);
        } catch {
          reject(new NetworkError("textbook: bad response"));
        }
        return;
      }
      if (xhr.status === 401) onUnauthorized?.();
      let detail: { code?: string; limit?: number; min?: number } | null = null;
      try {
        const d = JSON.parse(xhr.responseText)?.detail;
        if (d && typeof d === "object") detail = d;
      } catch {
        /* 본문이 JSON 이 아님 */
      }
      reject(new NetworkError(`textbook: server ${xhr.status}`, xhr.status, detail));
    };
    xhr.onerror = () => reject(new NetworkError("textbook: network"));
    xhr.ontimeout = () => reject(new NetworkError("textbook: timeout"));
    xhr.send(form);
  });
}

// ---- T2(이론): 매일 문제 ----

/** 문제 종류: ox(OX) / mc(객관식 4지선다) / word(단답형) / short(서술형) — 이 순서로 냄 */
export type QuizKind = "ox" | "mc" | "word" | "short";
export const QUIZ_KINDS: QuizKind[] = ["ox", "mc", "word", "short"];
export type KindCounts = Record<QuizKind, number>;

export type DailyResult = {
  answer: string | null;
  correct: boolean | null;
  score: number | null;
  feedback: string;
  /** auto(OX·객관식·단답형 정답 목록) / ai / teacher / pending(채점 대기) / missed(안 풂) */
  graded_by: "auto" | "ai" | "teacher" | "pending" | "missed";
  correct_choice: number | null;
  model_answer: string;
  explanation: string;
  tr: { model_answer: string; explanation: string } | null;
};
export type DailyItem = {
  id: string;
  kind: QuizKind;
  unit_title: string;
  question: string;
  choices: string[];
  page: number | null;
  printed_page: number | null;
  /** 내 앱 언어 번역 (한국어면 없음) */
  tr: { question: string; choices: string[] } | null;
  result: DailyResult | null;
  /** 반 정답률이 낮았던 수업 중 돌발 OX 를 다시 내는 문제 */
  review?: boolean;
  /** 틀린 개념 복습: 시험에서 반이 많이 틀린 장의 문제 */
  exam_review?: boolean;
};
export type MyDaily =
  | { ready: false; reason: "no_book" | "no_questions"; day: string }
  | { ready: true; day: string; book_id: string; items: DailyItem[]; done: number; total: number; score: number; max_score: number; streak: number };

const AI_TIMEOUT = 90000;
export const getMyDaily = (lang: string) => request<MyDaily>(`/daily?lang=${lang}`, {}, AI_TIMEOUT);
export const answerDaily = (questionId: string, answer: number | string, lang: string) =>
  request<DailyItem>("/daily/answer", json("POST", { question_id: questionId, answer, lang }), AI_TIMEOUT);
export const getDailyHistory = (lang: string) =>
  request<{ days: { day: string; items: DailyItem[]; done: number }[] }>(`/daily/history?lang=${lang}`, {}, AI_TIMEOUT);
export const reportQuestion = (questionId: string, reason: string) =>
  request<{ ok: boolean }>("/daily/report", json("POST", { question_id: questionId, reason }), BOARD_TIMEOUT);

export type QuizInfo = {
  status: "" | "running" | "ready" | "failed";
  done: number;
  total: number;
  error: string;
  running: boolean;
  hidden: number;
  reported: number;
  /** 장마다 지금 있는 문제 수 (숨긴 문제 빼고). body = 문제 만들 본문 장인지, auto_body = 자동 판별, reason = 뺀 까닭 */
  units: {
    key: string;
    title: string;
    start: number;
    end: number;
    printed_start: number;
    printed_end: number;
    counts: KindCounts;
    body: boolean;
    auto_body: boolean;
    reason: "" | "title" | "quiz";
    /** 이 장에서 문제를 만들 본문 쪽 수 */
    body_pages: number;
  }[];
  offset: number;
  per_unit_default: KindCounts;
  per_unit_max: KindCounts;
  /** 문제 만들 본문 쪽 (쪽 번호는 책에 인쇄된 번호) */
  scope: QuizScope | null;
  last_cleanup: { at: string; deleted: number; hidden: number } | null;
} & KindCounts;
export type QuizScope = {
  /** 앞쪽(표지·머리말·차례) 끝 쪽 */
  front_end: number | null;
  body_count: number;
  /** 본문 장 안에서 건너뛰는 쪽: quiz = 문제·정답 쪽, info = 책 정보 쪽, manual = 직접 뺀 쪽 */
  skipped: { page: number; reason: "quiz" | "info" | "manual" }[];
  skip: string;
  keep: string;
};
export type OffTopicReason = "meta" | "unit" | "front" | "info" | "quiz" | "manual";
export type OffTopicItem = { id: string; kind: QuizKind; question: string; unit_title: string; printed_page: number | null; status: string; reason: OffTopicReason };
/** 만들 범위: 고른 장, 또는 쪽 범위(책에 인쇄된 쪽). counts = 장마다 종류별 개수 */
export type QuizStartBody = { units?: string[]; page_from?: number; page_to?: number; counts: KindCounts; replace: boolean };
export type BankQuestion = {
  id: string;
  unit_key: string;
  unit_title: string;
  kind: QuizKind;
  question: string;
  choices: string[];
  answer: number | null;
  model_answer: string;
  explanation: string;
  page: number | null;
  status: "active" | "hidden";
  report_count: number;
  reasons: string[];
  /** admin = 관리자 문제 은행, tutor = 교육생이 웰디에게 요청해 만든 문제 */
  source?: "admin" | "tutor";
};
export type QuestionEdit = Partial<Pick<BankQuestion, "question" | "choices" | "answer" | "model_answer" | "explanation" | "status">> & {
  clear_reports?: boolean;
};
export const getQuizInfo = (bookId: string) => request<QuizInfo>(`/admin/textbooks/${bookId}/quiz`, {}, BOARD_TIMEOUT);
export const startQuiz = (bookId: string, body: QuizStartBody) =>
  request<QuizInfo>(`/admin/textbooks/${bookId}/quiz`, json("POST", body), BOARD_TIMEOUT);
export const saveQuizScope = (bookId: string, v: { units?: Record<string, boolean>; skip?: string; keep?: string }) =>
  request<QuizInfo>(`/admin/textbooks/${bookId}/quiz-scope`, json("PUT", v), BOARD_TIMEOUT);
export const findOffTopic = (bookId: string) =>
  request<{ items: OffTopicItem[]; total: number; counts: Record<OffTopicReason, number> }>(`/admin/textbooks/${bookId}/off-topic`, {}, BOARD_TIMEOUT);
export const cleanupOffTopic = (bookId: string, ids: string[]) =>
  request<{ deleted: number; hidden: number; backup: string | null }>(`/admin/textbooks/${bookId}/off-topic/cleanup`, json("POST", { ids }), 120000);
export const undoOffTopic = (bookId: string) =>
  request<{ restored: number; shown: number }>(`/admin/textbooks/${bookId}/off-topic/undo`, json("POST", {}), 120000);
export const listBankQuestions = (bookId: string, filter: "all" | "reported" | "hidden" | "tutor", kind: QuizKind | "" = "") =>
  request<{ items: BankQuestion[]; offset: number }>(`/admin/textbooks/${bookId}/questions?filter=${filter}&kind=${kind}`, {}, BOARD_TIMEOUT);
export const editBankQuestion = (id: string, v: QuestionEdit) =>
  request<{ ok: boolean }>(`/admin/questions/${id}`, json("PUT", v), BOARD_TIMEOUT);
export const deleteBankQuestion = (id: string) => request<{ ok: boolean }>(`/admin/questions/${id}`, { method: "DELETE" }, BOARD_TIMEOUT);
export type DailySettings = KindCounts;
export const getDailySettings = () => request<DailySettings>("/admin/daily-settings", {}, BOARD_TIMEOUT);
export const saveDailySettings = (v: DailySettings) => request<DailySettings>("/admin/daily-settings", json("PUT", v), BOARD_TIMEOUT);

export type DailyBoardStudent = {
  id: string;
  name: string;
  done: number;
  total: number;
  score: number;
  max_score: number;
  pending: number;
  streak: number;
  weak: string[];
};
export type DailyBoard = {
  day: string;
  students: DailyBoardStudent[];
  summary: { count: number; finished: number };
  weak_units: { title: string; wrong: number }[];
};
export const getDailyBoard = (courseId: string) => request<DailyBoard>(`/boards/courses/${courseId}/daily`, {}, BOARD_TIMEOUT);
export const getStudentDaily = (userId: string, day: string) =>
  request<{ day: string; items: DailyItem[] }>(`/daily/student/${userId}?day=${day}`, {}, BOARD_TIMEOUT);
export const setDailyScore = (userId: string, day: string, questionId: string, score: number) =>
  request<{ ok: boolean }>(`/daily/student/${userId}/${day}/${questionId}`, json("PUT", { score }), BOARD_TIMEOUT);

// ---- T3: AI 학습 보조 '웰디'와 대화 ----

export type TutorTurn = { q: string; a: string };
export type TutorReply = {
  /** 대화 기록 id (신고할 때) */
  id: string | null;
  /** AI 대답 (비어 있으면 key 를 번역해서 보여 준다) */
  reply: string;
  key: string | null;
  params: Record<string, string | number>;
  /** 근거 쪽 (PDF 쪽, 책에 인쇄된 쪽) */
  pages: { page: number; printed: number }[];
  /** 교재 밖 내용 */
  outside: boolean;
  /** 교재 쪽 열기 */
  open: { page: number; printed: number } | null;
  /** 대화 중 문제 (OX·객관식·단답형) */
  quiz: DailyItem | null;
  book_id: string | null;
  /** 찾은 교재 이름 (교재가 여러 권일 때 쪽 앞에 붙여 보여 줌) */
  book_title?: string;
  /** 오늘 남은 질문 수 (교육생만) */
  left: number | null;
  /** 전에 누가 한 같은 질문의 저장된 답 (AI 안 씀) */
  cached?: boolean;
  /** 이번에 새로 만들어 문제 은행에 넣은 문제 */
  made?: boolean;
  /** 앱 사용법 대답이면 갈 화면 (route) 과 그 화면 사용법 안내 이름 (없으면 null) */
  go?: { id: string; route: string; tour: string | null } | null;
};
export const askTutor = (
  text: string,
  lang: string,
  history: TutorTurn[],
  page?: number,
  lastPages: number[] | null = null,
  seenPage: number | null = null,
  bookId: string | null = null,
) =>
  request<TutorReply>(
    "/tutor/ask",
    json("POST", { text, lang, history, page: page ?? null, last_pages: lastPages, seen_page: seenPage, book_id: bookId }),
    AI_TIMEOUT,
  );
export type TutorEvent = { t: "delta"; text: string } | { t: "status"; key: string };

/** 웰디 대답을 쓰는 대로 받는다 (첫 문장부터 말하려고). 예전 서버면 한 번에 받는 방식으로. */
export async function askTutorStream(
  text: string,
  lang: string,
  history: TutorTurn[],
  page: number | undefined,
  lastPages: number[] | null,
  onEvent: (e: TutorEvent) => void,
  seenPage: number | null = null,
  ctrl: AbortController = new AbortController(),
  bookId: string | null = null,
): Promise<TutorReply> {
  const started = Date.now();
  let timer = setTimeout(() => ctrl.abort(), AI_TIMEOUT);
  const alive = () => {
    clearTimeout(timer);
    timer = setTimeout(() => ctrl.abort(), AI_TIMEOUT);
  };
  let res: Response;
  try {
    res = await fetch(`${API_URL}/tutor/ask/stream`, {
      method: "POST",
      headers: { ...authHeaders(), "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify({ text, lang, history, page: page ?? null, last_pages: lastPages, seen_page: seenPage, book_id: bookId }),
      signal: ctrl.signal,
    });
  } catch (e) {
    clearTimeout(timer);
    const err = e as Error;
    const secs = Math.round((Date.now() - started) / 1000);
    const msg = err?.message ?? String(e);
    throw new NetworkError(
      err?.name === "AbortError" || /cancel|abort/i.test(msg) ? `tutor: timeout ${secs}s` : `tutor: network ${secs}s ${msg}`,
    );
  }
  if (res.status === 404 || res.status === 405) {
    clearTimeout(timer);
    return askTutor(text, lang, history, page, lastPages, seenPage, bookId); // 아직 예전 서버
  }
  if (!res.ok) {
    clearTimeout(timer);
    const body = await res.text().catch(() => "");
    let detail: { code?: string } | null = null;
    try {
      const d = JSON.parse(body)?.detail;
      if (d && typeof d === "object") detail = d;
    } catch {
      // 본문이 JSON 이 아니면 무시
    }
    if (res.status === 401 && token) onUnauthorized?.();
    throw new NetworkError(`tutor: server ${res.status}`, res.status, detail);
  }
  let done: TutorReply | null = null;
  let buf = "";
  const take = (chunk: string) => {
    buf += chunk;
    let i: number;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      for (const line of block.split("\n")) {
        if (!line.startsWith("data: ")) continue;
        try {
          const ev = JSON.parse(line.slice(6));
          if (ev.t === "done") {
            const { t: _t, ...rest } = ev;
            done = rest as TutorReply;
          } else onEvent(ev as TutorEvent);
        } catch {
          // 깨진 줄은 건너뜀
        }
      }
    }
  };
  try {
    const reader = res.body?.getReader?.();
    const Decoder = (globalThis as { TextDecoder?: typeof TextDecoder }).TextDecoder;
    if (reader && Decoder) {
      const dec = new Decoder();
      for (;;) {
        const { value, done: end } = await reader.read();
        if (end) break;
        alive();
        if (value) take(dec.decode(value, { stream: true }));
      }
      take(dec.decode() + "\n\n");
    } else {
      take((await res.text()) + "\n\n");
    }
  } catch (e) {
    const err = e as Error;
    if (!done) {
      const secs = Math.round((Date.now() - started) / 1000);
      throw new NetworkError(
        err?.name === "AbortError" || /cancel|abort/i.test(err?.message ?? "") ? `tutor: timeout ${secs}s` : `tutor: network ${secs}s`,
      );
    }
  } finally {
    clearTimeout(timer);
  }
  if (!done) throw new NetworkError("tutor: network cut");
  return done;
}
export const answerTutorQuiz = (questionId: string, answer: number | string, lang: string) =>
  request<DailyItem>("/tutor/quiz", json("POST", { question_id: questionId, answer, lang }), BOARD_TIMEOUT);
export const reportTutor = (messageId: string, note = "") =>
  request<{ ok: boolean }>("/tutor/report", json("POST", { message_id: messageId, note }), BOARD_TIMEOUT);
export type TutorReport = {
  id: string;
  name: string;
  question: string;
  answer: string;
  printed: number[];
  report_note: string;
  reported_at: string;
  lang: string;
};
/** 틀린 개념 복습: 시험에서 반이 많이 틀린 장 (웰디 화면 추천 질문) */
export type ReviewUnit = { key: string; name: string; rate: number };
export const getTutorReview = () => request<{ units: ReviewUnit[] }>("/tutor/review", {}, BOARD_TIMEOUT);

/** 웰디에게 많이 한 질문 (최근 30일, 2명 이상이 물은 것만, 누가 물었는지는 없음) */
export type PopularCat = "all" | "theory" | "practice" | "app";
export type PopularItem = { q: string; n: number; cat: Exclude<PopularCat, "all"> };
export const getPopularQuestions = (lang: string) =>
  request<{ tabs: Record<PopularCat, PopularItem[]>; days: number }>(`/tutor/popular?lang=${encodeURIComponent(lang)}`, {}, BOARD_TIMEOUT);
export type ExamReview = {
  units: { key: string; title: string; rate: number }[];
  until: string;
  taken: number;
  min: number;
  active: boolean;
  same_book: boolean;
};

export const listTutorReports = () => request<{ items: TutorReport[] }>("/admin/tutor/reports", {}, BOARD_TIMEOUT);
export const clearTutorReport = (id: string) =>
  request<{ ok: boolean }>(`/admin/tutor/reports/${id}`, { method: "DELETE" }, BOARD_TIMEOUT);
export type TutorFaq = {
  id: string;
  question: string;
  answer: string;
  count: number;
  printed: number[];
  lang: string;
  outside: boolean;
  reported: boolean;
};
export type TutorCheck = {
  id: string;
  question: string;
  page_from: number;
  page_to: number;
  note: string;
  /** ok 맞음 / wrong_page 엉뚱한 쪽 / no_page 근거 쪽 없음 / said_missing "교재에 없다"고 함 / error_* 오류 */
  last_verdict: string;
  last_pages: number[];
  last_found: number[];
  last_reply: string;
  last_run_at: string | null;
  /** 서버가 교재 글로 다시 본 결과 (엉뚱한 쪽·근거 쪽 없음일 때만) */
  hint: { kind: "weldy_right" | "both" | "weldy_wrong" | "elsewhere" | "unclear"; page: number | null } | null;
};
export const listTutorChecks = () => request<{ items: TutorCheck[]; book: string | null }>("/admin/tutor/checks", {}, BOARD_TIMEOUT);
export const addTutorCheck = (question: string, pageFrom: number, pageTo: number) =>
  request<TutorCheck>("/admin/tutor/checks", json("POST", { question, page_from: pageFrom, page_to: pageTo }), BOARD_TIMEOUT);
export const editTutorCheck = (id: string, pageFrom: number, pageTo: number) =>
  request<TutorCheck>(`/admin/tutor/checks/${id}`, json("PATCH", { page_from: pageFrom, page_to: pageTo }), BOARD_TIMEOUT);
export const deleteTutorCheck = (id: string) =>
  request<{ ok: boolean }>(`/admin/tutor/checks/${id}`, { method: "DELETE" }, BOARD_TIMEOUT);
export const seedTutorChecks = () => request<{ added: number }>("/admin/tutor/checks/seed", { method: "POST" }, BOARD_TIMEOUT);
export const runTutorCheck = (id: string) =>
  request<TutorCheck>(`/admin/tutor/checks/${id}/run`, { method: "POST" }, AI_TIMEOUT);
export const listTutorFaq = (days = 30) =>
  request<{ items: TutorFaq[]; days: number }>(`/admin/tutor/faq?days=${days}`, {}, BOARD_TIMEOUT);

// ---- T4(이론): 학습 보드 (모든 사용자) ----

export type BoardSort = "solved" | "score" | "rate";
export type BoardUnit = { unit_key: string; title: string; attempts: number; correct: number; rate: number };
export type BoardRow = {
  user_id: string;
  name: string;
  courses: string[];
  /** 푼 문제 수 (같은 문제는 처음 한 번만) */
  solved: number;
  correct: number;
  /** 문제 하나 10점 만점의 합 */
  score: number;
  /** 정답률 % */
  rate: number;
  /** 매일 문제 / 웰디 대화 중 푼 수 */
  daily: number;
  tutor: number;
  /** 수업 중 돌발 OX */
  live?: number;
  /** 🔥 매일 문제 연속 일수 */
  streak: number;
  /** 정답률 순에서 아직 문제 수가 모자라면 null */
  rank: number | null;
  rank_note?: "need_more";
  weak_unit?: BoardUnit | null;
} & AvatarFields;
export type BoardTopic = {
  topic: string;
  count: number;
  users: number;
  question: string;
  answer: string;
  pages: { page: number; printed: number }[];
};
export type BoardWrong = {
  qid: string;
  attempts: number;
  wrong: number;
  /** 정답률 % */
  rate: number;
  /** 가장 많이 고른 오답 보기 번호 (0부터) */
  top_wrong: number | null;
  top_wrong_n: number;
  item: DailyItem & {
    reveal: { correct_choice: number | null; model_answer: string; explanation: string; tr: { model_answer: string; explanation: string } | null };
  };
};
export type StudyBoard = {
  book: { id: string; title: string } | null;
  /** 볼 수 있는 교재 (두 권 이상이면 고르기) */
  books?: BookBrief[];
  hidden?: boolean;
  rows: BoardRow[];
  me: BoardRow | null;
  total: number;
  topics: BoardTopic[];
  /** 아직 주제를 붙이는 중인 질문 수 */
  tagging: number;
  wrong: BoardWrong[];
  units: BoardUnit[];
  min_rate_solved: number;
  min_wrong_users: number;
  /** 이번 주 성장왕 (이번 주 vs 지난주 정답률) */
  growth: BoardGrowth[];
  min_growth: number;
  /** 과정 대항전 */
  courses: BoardCourse[];
  /** 교사·행정·관리자에게만 */
  staff: BoardStaff | null;
};
export type BoardGrowth = { user_id: string; name: string; last_rate: number; this_rate: number; delta: number; solved: number } & AvatarFields;
export type BoardCourse = {
  course_id: string;
  name: string;
  students: number;
  active: number;
  participation: number;
  avg_solved: number;
  avg_rate: number;
  avg_score: number;
};
export type BoardStaff = {
  idle: { user_id: string; name: string; last_day: string | null }[];
  weak: { course_id: string; name: string; units: BoardUnit[] }[];
  tutor_reports: { id: string; question: string; answer: string; report_note: string; reported_at: string }[];
  question_reports: { question_id: string; question: string; book_id: string | null; reason: string; created_at: string }[];
  /** 기간 안 돌발 OX 를 놓친 교육생 (놓친 수 / 낸 수) */
  live_missed?: { user_id: string; name: string; missed: number; total: number }[];
};
export const getStudyBoard = (q: { course: string; period: RankPeriod; sort: BoardSort; lang: string; book_id?: string }) =>
  request<StudyBoard>(`/study-board?${new URLSearchParams(q).toString()}`, {}, BOARD_TIMEOUT);
export const getStudyBoardUser = (userId: string, period: RankPeriod, bookId = "") =>
  request<{ units: BoardUnit[] }>(`/study-board/user/${userId}?period=${period}&book_id=${bookId}`, {}, BOARD_TIMEOUT);


// ---- 월요일 인사말: 지난주 결산 ----

export type LastWeek = {
  /** 오늘이 월요일(한국 시간)인지 */
  monday: boolean;
  start?: string;
  end?: string;
  /** 교육생 본인 */
  me: {
    solved: number;
    rate: number;
    score: number;
    live: number;
    rank: number | null;
    ranked: number;
    prev_solved: number;
    prev_rate: number | null;
    weak_unit: string | null;
  } | null;
  /** 교사·관리자: 맡은 반 */
  courses: BoardCourse[];
  top: { name: string; solved: number } | null;
};
export const getLastWeek = () => request<LastWeek>("/study-board/last-week", {}, BOARD_TIMEOUT);

// ---- T5 수업 중 돌발 OX ----

const JSON_HEADERS = { "Content-Type": "application/json" };

/** wait = 이어서 내는 다음 문제를 준비하는 중 */
export type LivePhase = "prep" | "open" | "ended" | "wait";
/** 교육생 화면 (3초마다) */
export type LiveNow = {
  id: string;
  phase: LivePhase;
  question: string;
  tr: string | null;
  seconds: number;
  /** 남은 초 (열려 있을 때만) */
  left: number | null;
  /** 0 = O, 1 = X */
  my_answer: number | null;
  result: {
    answer: number;
    correct: boolean | null;
    explanation: string;
    tr_explanation: string | null;
    page: number | null;
    printed_page?: number;
    book_id: string | null;
    /** 반 정답률: 문제가 끝난 뒤에만 (그 전에는 null) */
    rate: number | null;
    answered: number | null;
    explain_status: "none" | "making" | "ready" | "failed";
    explain: string | null;
  } | null;
  /** 여러 문제를 낼 때: 내가 지금 풀 문제(0부터)·모두 몇 문제. 답을 고르면 다른 사람을 기다리지 않고 넘어간다 */
  set_index?: number;
  set_total?: number;
  /** 여러 문제: 내 마지막 문제까지 풀었거나 시간이 끝난 뒤의 결과 (한 문제일 때는 result) */
  set_results?: LiveSetRow[] | null;
};
export type LiveSetRow = {
  question: string;
  tr: string | null;
  answer: number;
  my_answer: number | null;
  correct: boolean | null;
  explanation: string;
  tr_explanation: string | null;
  rate: number | null;
};
/** 같은 반 친구의 최근 진수식 (G1 웰디의 조선소, 10분 동안) */
export type LaunchNews = { id: string; name: string; kind: GameShipKind; at: string };
/** 관리자(선생님)가 보낸 게임 자원 (받은 것만) */
export type GameGift = { id: string; memo: string; at: string | null; steel?: number; rods?: number; tech?: number; passes?: number; fame?: number };
export const getLiveNow = (lang: string) => request<{ quiz: LiveNow | null; launches?: LaunchNews[]; gifts?: GameGift[]; caption?: { code: string; course: string } | null }>(`/live/now?lang=${lang}`, {}, 8000);
/** 답 고르기: 한 번 고르면 바꿀 수 없다. 한 문제짜리는 맞았는지가, 여러 문제는 자기 다음 문제(마지막이면 결과)가 바로 온다 */
export const answerLive = (quiz_id: string, answer: number, lang = "ko", index?: number) =>
  request<{ ok: boolean; quiz?: LiveNow }>("/live/answer", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ quiz_id, answer, lang, index }) }, 8000);

/** 교사 실시간 화면 */
export type LiveTeacher = {
  id: string;
  course_id: string;
  phase: LivePhase;
  question: string;
  answer: number;
  explanation: string;
  page: number | null;
  seconds: number;
  left: number | null;
  targets: number;
  answered: number;
  o: number;
  x: number;
  /** 아직 안 답한 교육생 이름 */
  waiting: string[];
  /** 끝난 뒤 틀린 교육생 이름 */
  wrong: string[];
  stats: { answered: number; correct: number; targets: number; rate: number } | null;
  explain_status: "none" | "making" | "ready" | "failed";
  explain: string | null;
};
export type LiveBankItem = {
  id: string;
  question: string;
  answer: number;
  explanation: string;
  unit_title: string;
  page: number | null;
  printed_page: number | null;
};
export type LiveSetup = {
  courses: Course[];
  /** 고른 반 (반 교재·장 목록의 기준) */
  course_id?: string;
  /** 그 반 교재 목록 (두 권 이상이면 고르기) */
  books?: BookBrief[];
  book: { id: string; title: string } | null;
  units: { unit_key: string; title: string; ox: number }[];
  seconds: number[];
  default_seconds: number;
  /** 반 id → 지금 열려 있는 문제 id */
  live: Record<string, string>;
};
export type LiveHistoryItem = {
  id: string;
  question: string;
  answer: number;
  seconds: number;
  started_at: string;
  ended_at: string | null;
  answered: number;
  correct: number;
  targets: number;
  rate: number | null;
  explain: string;
};
const post = <T>(path: string, body: unknown = {}, timeout = 30000) =>
  request<T>(path, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) }, timeout);
export const getLiveSetup = (courseId = "", bookId = "") =>
  request<LiveSetup>(`/live/setup?${new URLSearchParams({ course_id: courseId, book_id: bookId }).toString()}`);
export const pickLive = (body: { course_id: string; book_id?: string; unit_key: string; exclude: string[]; make?: boolean }) =>
  post<{ question: LiveBankItem | null; left?: number; made?: boolean; can_make?: boolean }>("/live/pick", body, 90000);
export const getLiveBank = (unitKey: string, courseId = "", bookId = "") =>
  request<{ items: LiveBankItem[] }>(`/live/bank?${new URLSearchParams({ unit_key: unitKey, course_id: courseId, book_id: bookId }).toString()}`);
export const startLive = (body: { course_id: string; book_id?: string; question_id?: string; text?: string; answer?: number; seconds: number }) =>
  post<{ quiz: LiveTeacher }>("/live/start", body);
export const getLiveStatus = (id: string) => request<{ quiz: LiveTeacher }>(`/live/status/${id}`, {}, 8000);
export const endLive = (id: string) => post<{ quiz: LiveTeacher }>(`/live/end/${id}`);
export const explainLive = (id: string) => post<{ quiz: LiveTeacher }>(`/live/explain/${id}`);
export const getLiveHistory = (courseId: string) =>
  request<{ day: string; items: LiveHistoryItem[] }>(`/live/history?course_id=${courseId}`);

// ---- G1 게임: 웰디의 조선소 ----

export type GameBuildingType =
  | "hq" | "yard" | "rodstore" | "cutting" | "welding" | "academy" | "dock" | "pier"
  | "battery" | "missile" | "mine" | "asw" | "radar" | "wall" | "trainhall" | "dorm" | "garage" | "rally";
/** G2b 방어 시설 힘: 연결된 교재 장의 내 정답률에 따라 0.7~1.3배 */
export type GameDefense = {
  hp: number;
  dmg: number;
  range: number;
  mult: number;
  /** 장 정답률 % (푼 문제가 3개 미만이면 null) */
  rate: number | null;
  n: number;
  /** 레이더 탑 사거리 안 */
  boost: boolean;
  buff?: number;
  unit: { key: string; title: string; pdf_page: number; no: number } | null;
};
export type GameWeaponKind = "gun" | "sonar" | "torpedo" | "ciws" | "asm";
export type GameCost = { steel: number; rods: number };
export type GameRes = { steel: number; rods: number; tech: number; passes: number; fame: number };
export type GameBlock = "busy" | "max" | "exam" | "hq_level" | null;
export type GameExamKind = "ox" | "mc" | "word" | "short";
/** 본관 승급 시험 조건 (관리자 설정) */
export type GameExamSpec = { counts: Record<GameExamKind, number>; total: number; pass: number; passed: boolean };
export type GameBuilding = {
  id: string;
  type: GameBuildingType;
  level: number;
  x: number;
  y: number;
  w: number;
  h: number;
  fixed: boolean;
  /** 해안(땅 오른쪽 끝)에만 놓는 건물 (군항 부두) */
  coast?: boolean;
  /** 땅 방어 배치(관리자 스위치)가 켜졌을 때 바다에 남은 장벽·기뢰 = 보관함: 전투에 안 나옴, 땅으로 옮기면 다시 쓰임 */
  stashed?: boolean;
  busy_until: string | null;
  /** 공사 남은 초 (공사 중일 때만) */
  left?: number;
  /** 이번 공사 전체 초 (진행 막대용) */
  total?: number;
  speed?: { tech: number; passes: number };
  pending: number;
  just_done: boolean;
  block: GameBlock;
  next?: { level: number; cost: GameCost; seconds: number; exam?: GameExamSpec };
  rate?: number;
  cap?: number;
  /** 군항 부두: 함대에 둘 수 있는 전투함 수 */
  fleet_cap?: number;
  /** 기숙사·장비 정비고: 머물 수 있는 자리, 레벨마다 늘어나는 수 */
  room?: number;
  room_step?: number;
  defense?: GameDefense;
  /** 바다에 놓는 것 (기뢰밭·방파 장벽) */
  sea?: boolean;
  /** 작업 반장 없이 바로 짓고 올림 (방파 장벽) */
  instant?: boolean;
};
/** 전투함 (G2a는 고속정·호위함만 만들 수 있음) */
export type GameWarKind = "patrol" | "frigate" | "destroyer" | "submarine" | "landing";
export type GameWarLock = "soon" | "hq" | "pier" | "pier_level" | "fleet_full" | null;
export type GameReclaim = {
  stage: number;
  max: number;
  /** 지금 열린 마지막 단계 */
  open: number;
  grid: number;
  sea: number;
  next: { stage: number; grid: number; sea: number; hq: number; cost: GameCost; seconds: number } | null;
  block: "busy" | "max" | "soon" | "hq_level" | "builders" | null;
  left?: number;
  speed?: { tech: number; passes: number };
};
export type GameShipKind = "barge" | "bulk" | "container" | "lng" | "offshore";
export type GameTip = { id: string; [k: string]: string | number };
export type GameScrap = { id: string; x: number; y: number; kind: "pipe" | "plate" | "drum" };
export type GameTodoKey = "daily" | "supply" | "crew" | "battle";

export type GameState = {
  enabled: boolean;
  /** 땅 전체 공격·땅 방어 배치 켜짐 (박사 승인 2026-12-20, 관리자 스위치) */
  land_battle?: boolean;
  now: string;
  resources: GameRes;
  caps: { steel: number; rods: number };
  /** 용접봉 → 강판 바꾸기: 강판 1 = 용접봉 rate, 하루 day_max(0 = 끔), 오늘 바꾼 강판 used */
  swap?: { rate: number; day_max: number; used: number };
  pending: { steel: number; rods: number };
  /** 창고 자리가 없어 아직 못 들어온 공부 보상 (자리가 나면 들어옴) */
  waiting?: { steel: number; rods: number };
  /** 이번에 창고가 가득 차서 버려진 강판·용접봉 (없으면 null) */
  dropped?: { steel: number; rods: number } | null;
  builders: { total: number; busy: number };
  run_today: boolean;
  hq_level: number;
  /** 집결장에 보일 대원: 싸울 수 있는 수·부상 수·자리 */
  crews?: { have: Record<CrewKind, number>; hurt: number; used: number; cap: number; hurt_until: string | null };
  grid: number;
  /** 바다 줄 수 (간척하면 늘어남) */
  sea?: number;
  buildings: GameBuilding[];
  catalog: {
    type: GameBuildingType; cost: GameCost; seconds: number; unlock: number; locked: boolean; w: number; h: number; coast?: boolean;
    /** 방어 시설: 지은 수·지금 본관에서 최대·다 지음·더 지을 수 있는 본관 레벨 */
    defense?: boolean; have?: number; max?: number; full?: boolean; more_at?: number | null; sea?: boolean; instant?: boolean;
  }[];
  ships: { kind: GameShipKind; cost: GameCost; fame: number; pay: { steel: number; rods: number; tech: number }; first_bonus: number; dock: number; units: number; lock: "dock" | "units" | null; seconds: number }[];
  ship: { id: string; kind: GameShipKind | GameWarKind; war?: boolean; stage: number; left: number; stage_left?: number; ready: boolean; stage_seconds: number; speed: { tech: number; passes: number } } | null;
  /** 군항 부두에서 만들고 있는 전투함 (도크의 상선과 따로) */
  war_build?: GameState["ship"];
  delivered: GameShipKind[];
  warships?: { kind: GameWarKind; cost: GameCost; hp: number; power: number; slots: number; pier: number; hq: number; lock: GameWarLock; seconds: number; /** 태울 수 있는 대원 자리 */ seats?: number }[];
  fleet?: {
    cap: number;
    building: number;
    ships: {
      id: string; kind: GameWarKind; no: number; hp: number; power: number; slots: number; seats?: number;
      hull?: number; weapons?: GameWeaponKind[]; max_hp?: number; attack?: number; damage?: number;
      hull_next?: { level: number; cost: GameCost & { tech: number }; block: "max" | "hq_level" | null };
      /** 수리 중이면 남은 초 */
      repair_left?: number;
      repair_speed?: { tech: number; passes: number };
      /** 다쳤고 수리 전이면 수리 비용·시간 */
      repair?: { rods: number; seconds: number };
    }[];
  };
  /** 무기 연구 (연구소 레벨에 따라 열림) */
  weapons?: {
    academy: number;
    list: { kind: GameWeaponKind; level: number; power: number; academy: number; tech: number; lock: "academy" | null;
      next: { level: number; cost: GameCost & { tech: number }; power: number; block: "max" | "hq_level" | null } | null }[];
  };
  reclaim?: GameReclaim | null;
  units: {
    done: number;
    total: number;
    next: { key: string; title: string; pdf_page: number; seen: number; pages: number; correct: number } | null;
    rule: { pages_pct: number; correct: number };
  };
  book_id: string | null;
  rewards: { steel: number; rods: number; tech: number; passes: number; why: Record<string, number> } | null;
  tutorial: { done: boolean; step: number | null; steps: { id: string; ok: boolean }[]; spot: { x: number; y: number } | null };
  speed_rule: { tech_minutes: number; pass_hours: number };
  earn: Record<string, number>;
  supply?: { counts: Record<string, number>; total: number; steel: number; rods: number; day_max: number; done_today: number };
  tips: GameTip[];
  collected?: { steel: number; rods: number };
  /** 처음 따라 하기 첫 '생산분 받기' 선물이면 true */
  collect_gift?: boolean;
  /** 방금 진수식(인도)한 배: 받은 것 전부 */
  delivered_now?: { kind: GameShipKind; fame: number; first: boolean; count: number; got: { fame: number; steel: number; rods: number; tech: number; passes?: number } };
  /** 방금 군항 부두에 들어온 전투함 */
  commissioned_now?: { kind: GameWarKind; no: number; count: number; cap: number };
  /** 선생님이 보낸 자원 중 아직 '받았어요'를 안 누른 것 */
  gifts?: GameGift[];
  /** 땅 위 폐자재 (누르면 치우기 → 자원 조금) */
  scraps?: GameScrap[];
  scrap_reward?: { steel: number; rods: number };
  /** 오늘 할 일 4가지 (다 하면 하루 한 번 보상) */
  todo?: { items: { key: GameTodoKey; done: boolean }[]; reward: { tech: number; steel: number }; claimed: boolean };
};
const GAME_TIMEOUT = 90000;
export const getGame = (lang: string) => request<GameState>(`/game/state?lang=${lang}`, {}, GAME_TIMEOUT);
export const gameBuild = (type: GameBuildingType, x: number, y: number) => post<GameState>("/game/build", { type, x, y }, GAME_TIMEOUT);
/** 방파 장벽 여러 칸 한 번에 (놓을 수 없는 칸은 건너뜀) */
export const gameWallsBuild = (spots: number[][]) =>
  post<GameState & { placed: number; skipped: number }>("/game/walls/build", { spots }, GAME_TIMEOUT);
export const gameSwap = (steel: number) => post<GameState>("/game/swap", { steel }, GAME_TIMEOUT);
export const gameUpgrade = (id: string) => post<GameState>("/game/upgrade", { id }, GAME_TIMEOUT);
export const gameMove = (id: string, x: number, y: number) => post<GameState>("/game/move", { id, x, y }, GAME_TIMEOUT);
export const gameScrapClear = (id: string) => post<GameState>("/game/scrap/clear", { id }, GAME_TIMEOUT);
export const gameTodoClaim = () => post<GameState>("/game/todo/claim", {}, GAME_TIMEOUT);
/** G3 자재 지원: 같은 반 친구 목록·오늘 보낸 것·내 요청 */
export type GameClass = {
  members: { id: string; name: string; hq: number; need: "steel" | "rods" | null }[];
  amount: number; tech: number; sent: string | null; need: "steel" | "rods" | null;
  got_today: { from: string; steel: number; rods: number }[]; on: boolean;
};
export const getGameClass = () => request<GameClass>("/game/class", {}, GAME_TIMEOUT);
export const gameGift = (to: string, kind: "steel" | "rods") =>
  post<{ class: GameClass; state: GameState }>("/game/gift", { to, kind }, GAME_TIMEOUT);
export const gameNeed = (kind: "steel" | "rods") => post<{ class: GameClass }>("/game/need", { kind }, GAME_TIMEOUT);

/** 주간 반 대항전 (월 0시 ~ 토 0시, 점수는 서버 계산) */
export type GameContestRow = {
  week: string;
  done: boolean;
  ends_at: string;
  us: { id: string; name: string; score: number };
  them: { id: string; name: string } | null;
  target: number | null;
  rival_score: number | null;
  won?: boolean;
  me: { study: number; battle: number };
};
export type GameContest = {
  on: boolean;
  ready?: boolean;
  row?: GameContestRow | null;
  caps?: { study: number; battle: number };
  pts?: Record<"daily" | "ox" | "crew" | "star" | "pirate" | "defend", number>;
  next_start?: string;
  prize?: { steel: number; rods: number; fame: number; join: number };
  reward?: { week: string; won: boolean; steel: number; rods: number; fame: number } | null;
  history?: { week: string; rival: string | null; score: number; rival_score: number | null; won: boolean }[];
};
export const getGameContest = () => request<GameContest>("/game/contest", {}, GAME_TIMEOUT);
export const gameContestClaim = (week: string, force = false) =>
  post<{ contest: GameContest; state: GameState; got: { steel: number; rods: number; fame: number } }>("/game/contest/claim", { week, force }, GAME_TIMEOUT);
export type AdminContest = {
  ready: boolean;
  week?: string;
  rows: { course: string; rival: string | null; score: number; rival_score: number | null; done: boolean; won: boolean | null }[];
};
/** 월 시즌 명성 순위 (우리 반 / 전체) */
export type GameSeasonRow = { id: string; name: string; fame: number; rank: number; course: string; badge: string | null };
export type GameSeason = {
  on: boolean;
  season?: string;
  ends_at?: string;
  keep_pct?: number;
  scope?: "class" | "all";
  courses?: { id: string; name: string }[];
  rows?: GameSeasonRow[];
  total?: number;
  me?: GameSeasonRow | null;
  my_badges?: { season: string; badge: string; rank: number; fame: number }[];
  class_name?: string;
};
export const getGameSeason = (scope: "class" | "all" = "class", course?: string | null) =>
  request<GameSeason>(`/game/season?scope=${scope}${course ? `&course=${course}` : ""}`, {}, GAME_TIMEOUT);
export const adminSeasonFinish = () =>
  post<{ season: string; count: number; top: { badge: string; rank: number; fame: number }[] }>("/admin/game/season/finish", {}, GAME_TIMEOUT);
/** 교사 학습 보드 '게임' 칸 */
export type TeacherGame = {
  week: string;
  warn: { attacks: number; days: number };
  game_on: boolean;
  time_lock: boolean;
  contest_on: boolean;
  classes: {
    id: string;
    name: string;
    score: number;
    active: number;
    contest: { rival: string | null; score: number; rival_score: number | null; done: boolean; won: boolean | null } | null;
    people: { id: string; name: string; study: number; battle: number; days: number; attacks: number; hq: number; seen: boolean; warn: boolean }[];
  }[];
};
export const getTeacherGame = (course = "all") => request<TeacherGame>(`/game/teacher?course=${encodeURIComponent(course)}`, {}, GAME_TIMEOUT);
/** 관리자 게임 통계 */
export type AdminGameStats = {
  days: { day: string; raid: number; pirate: number }[];
  stages: { stage: number; players: number }[];
  hq: { avg: number; dist: { level: number; n: number }[] };
  players: number;
  full: { n: number; names: string[] };
  low: { n: number; names: string[]; under: { steel: number; rods: number } };
  repair: { ships: number; players: number };
  full_pct: number;
};
export const adminGameStats = () => request<AdminGameStats>("/admin/game/stats", {}, GAME_TIMEOUT);
export const adminGetContest = () => request<AdminContest>("/admin/game/contest", {}, GAME_TIMEOUT);
export const adminContestPair = () => post<AdminContest>("/admin/game/contest/pair", {}, GAME_TIMEOUT);
export const adminContestFinish = () => post<AdminContest>("/admin/game/contest/finish", {}, GAME_TIMEOUT);
export const gameCollect = () => post<GameState>("/game/collect", {}, GAME_TIMEOUT);
export const gameSpeedup = (target: string, using: "tech" | "pass") => post<GameState>("/game/speedup", { target, using }, GAME_TIMEOUT);
export const gameReclaim = () => post<GameState>("/game/reclaim", {}, GAME_TIMEOUT);
export const gameShipStart = (kind: GameShipKind | GameWarKind) => post<GameState>("/game/ship/start", { kind }, GAME_TIMEOUT);
/** 다 만든 배 내보내기: war=true 는 군항 부두의 전투함, false 는 도크의 상선 */
export const gameShipNext = (war: boolean) => post<GameState>("/game/ship/next", { war }, GAME_TIMEOUT);
export const gameGiftsSeen = (ids: string[]) => post<GameState>("/game/gifts/seen", { ids }, GAME_TIMEOUT);
export const gameWeaponResearch = (kind: GameWeaponKind) => post<GameState>("/game/weapon/research", { kind }, GAME_TIMEOUT);
export const gameWeaponUpgrade = (kind: GameWeaponKind) => post<GameState>("/game/weapon/upgrade", { kind }, GAME_TIMEOUT);
export const gameWarshipHull = (id: string) => post<GameState>("/game/warship/hull", { id }, GAME_TIMEOUT);
export const gameWarshipFit = (id: string, weapons: GameWeaponKind[]) => post<GameState>("/game/warship/fit", { id, weapons }, GAME_TIMEOUT);
export const gameRepair = (id: string) => post<GameState>("/game/warship/repair", { id }, GAME_TIMEOUT);
export type GameLane = "north" | "middle" | "south";
export type GamePirate = {
  stages: {
    no: number; stars: number; open: boolean;
    /** 이달의 해적 선단 (7번째, 달마다 배치가 바뀜, 이달 처음 딴 별마다 명성) */
    monthly?: boolean; month?: string; star_fame?: number[];
    reward: { steel: number; rods: number; tech: number; fame: number }; counts: Record<string, number>; power: number;
    /** 작전 짜기 지도용 배치 (id = 목표 순서 번호) */
    base: { id: number; type: string; level: number; x: number; y: number; w: number; h: number }[];
    /** 땅 전체 공격이 켜진 사람: 실제 전투와 같은 땅 배치 (숨은 함정 뺌) */
    land_base?: { id: number; type: string; level: number; x: number; y: number; w: number; h: number }[];
    guards?: Partial<Record<CrewKind, number>>;
  }[];
  ready: number;
  lanes: GameLane[];
  max_ships: number;
  history: { id: string; stage: number; stars: number; at: string | null; pct: number | null }[];
  typhoon: { done_today: boolean; wall_pct: number; wall_part: number; quiz: number; steel: number; rods: number; tech: number };
  crews: GameCrews;
  map: GameRaidMap;
  /** 땅 전체 공격이 켜진 사람: 미니지도 크기 (land 오른쪽 3칸 = 배가 닿는 바다) */
  land_map?: GameRaidMap;
  /** 관리자 시험 출동 (박사 2026-12-20): 고를 수 있는 시험 군대. 관리자만 */
  test_armies?: TestArmy[];
};
export type TestArmy = "mid" | "big" | "max";
/** 작전 짜기·상륙 전투 지도 (lanes = 바닷길 y 위치) */
export type GameRaidMap = { w: number; h: number; land: number; lanes?: Record<GameLane, number> };
/** 친구 조선소를 지금 공격할 수 없는 이유 */
export type RaidBlock = "self" | "pvp_off" | "same_course" | "time_lock" | "shield" | "same_today" | "day_max" | "need_daily"
  | "newbie" | "resting" | "level_gap";
/** G2c-3 작전 짜기용 친구 조선소 */
export type GameRaidTarget = {
  id: string;
  name: string;
  hq: number;
  base: { id: number; type: string; level: number; x: number; y: number; w: number; h: number }[];
  map: GameRaidMap;
  loot: { steel: number; rods: number };
  loot_half: boolean;
  same: boolean;
  block: RaidBlock | null;
  block_info: Record<string, number | string>;
  morale: number;
  guards?: Partial<Record<CrewKind, number>>;
  /** 땅 전체 공격이 켜진 사람: 실제 전투와 같은 땅 배치·지도 */
  land_base?: { id: number; type: string; level: number; x: number; y: number; w: number; h: number }[];
  land_map?: GameRaidMap;
};
/** 방어 기록 한 줄 */
export type GameDefenseRow = {
  id: string; at: string | null; stars: number; pct: number | null; lane: GameLane | null; by: string; by_id: string;
  lost: { steel?: number; rods?: number }; defend: { rods?: number; fame?: number }; seen: boolean; revenge_used: boolean;
  revenge_block?: RaidBlock | null; revenge_info?: Record<string, number | string>;
};
export type GameDefenseLog = {
  log: GameDefenseRow[]; unseen: number; tip: { id: string; lane?: GameLane; n?: number }; shield: number; ready: boolean;
};
export const getRaidTarget = (id: string) => request<GameRaidTarget>(`/game/raid/target/${id}`, {}, GAME_TIMEOUT);
export const gameMoraleStart = (lang: string) =>
  post<{ id: string; total: number; questions: GameExamQuestion[] }>("/game/raid/morale/start", { lang }, GAME_TIMEOUT);
export const getDefense = () => request<GameDefenseLog>("/game/defense", {}, GAME_TIMEOUT);
export const gameDefenseSeen = () => post<{ ok: boolean }>("/game/defense/seen", {}, GAME_TIMEOUT);
/** G2c-2 상륙 대원 */
export type CrewKind = "welder" | "fitter" | "forklift" | "transporter" | "piper" | "safety" | "crane";
/** 서버와 같은 순서 (다시 보기 기록의 대원 번호) */
export const CREW_KINDS: CrewKind[] = ["welder", "fitter", "forklift", "transporter", "piper", "safety", "crane"];
export type CrewHome = "dorm" | "garage";
export type GameCrews = {
  have: Record<CrewKind, number>;
  pts: number;
  cap: number;
  total: number;
  specs: Record<CrewKind, { hp: number; dmg: number; speed: number; cost: number; home: CrewHome; unlock: number; seats: number }>;
  capacity: Record<string, number>;
  quiz: number;
  /** 방어하다 다쳐서 쉬는 대원 (곧 돌아옴) */
  hurt: Record<CrewKind, number>;
  hurt_until: string | null;
  /** 집결장 자리 (사람 1·장비 2자리), 집결장 수 */
  rally?: { used: number; cap: number; n: number };
  trainhall: number;
};
/** 자동 전투 결과 + 다시 보기 기록 */
export type GameBattle = {
  id: string;
  stage: number;
  lane: GameLane;
  target: "defense" | "hq";
  stars: number;
  pct: number;
  hq_down: boolean;
  ticks: number;
  tick_sec: number;
  sonar: boolean;
  base: { id: number; type: string; level: number; x: number; y: number; w: number; h: number; max: number; hidden?: boolean }[];
  ships: { id: string; kind: GameWarKind; max_hp: number; hp: number; out: boolean; weapons: GameWeaponKind[]; sent?: boolean; load?: number }[];
  /** s = 전투함 [x, y, 체력, 물러남, (시간차 전투) 아직 안 보냄], b = 해적 시설 체력, f = 쏜 것 ["s"|"d", 쏜 쪽, 맞은 쪽] */
  frames: { s?: ([number, number, number, number] | [number, number, number, number, number])[]; b: number[]; f: [string, number, number][]; c?: [number, number, number, number][]; d?: [number, number, number, number][] }[];
  events: { t: number; down?: number; boom?: number; ship?: number; spot?: number; retreat?: number; gun?: [number, number]; drop?: number; refused?: number; why?: string }[];
  map: GameRaidMap;
  note: { id: string };
  got?: { steel: number; rods: number; tech: number; fame: number };
  first_stars?: number;
  /** G2c-2 상륙 전투 */
  raid?: boolean;
  landing?: number;
  order?: number[];
  landed_at?: number | null;
  crews?: { kind: CrewKind; max: number }[];
  crew_sent?: Record<CrewKind, number>;
  crew_lost?: Record<CrewKind, number>;
  /** 방어 대원 */
  guards?: { kind: CrewKind; max: number }[];
  guard_sent?: Record<CrewKind, number>;
  guard_lost?: Record<CrewKind, number>;
  hurt_minutes?: number;
  /** G2c-3 친구 조선소 공격 */
  kind?: "pirate" | "raid";
  attacker?: { id: string; name: string };
  defender?: { id: string; name: string };
  lost?: { steel: number; rods: number };
  defend?: { rods: number; fame: number };
  morale?: { right: number; total: number; mult: number };
  revenge?: boolean;
  /** 시간차 출동 전투: 배를 보낸 때(칸)·배 번호·해안 자리 */
  live?: boolean;
  deploys?: { t: number; ship: number; y: number }[];
  max_ticks?: number;
  /** 땅 전체 공격 (박사 승인 2026-12-20): 건물·장벽 둘레 pad 칸 밖 어디든 대원·함포 지원을 내림 */
  land?: boolean;
  /** 관리자 시험 출동: 별·보상·기록이 남지 않음 */
  test?: boolean;
  /** 전투가 시작된 칸 (그 전은 준비 시간), 준비 시간 칸 수 */
  start_tick?: number;
  prep_ticks?: number;
  pad?: number;
  /** 아직 안 내린 대원, 남은 함포 지원, 처음 함포 지원 수 */
  left?: Partial<Record<CrewKind, number>>;
  guns_left?: number;
  guns?: number;
  /** 받아들인 내리기 기록 */
  drops?: { t: number; kind: string; x: number; y: number }[];
  /** 화면 위: 별 3개일 때 가져올 수 있는 것(친구), 단계 보상(해적) */
  loot?: { steel: number; rods: number };
  reward?: { steel: number; rods: number; tech: number; fame: number };
};
export const getPirate = () => request<GamePirate>("/game/pirate", {}, GAME_TIMEOUT);
/** 시간차 출동 전투: 출동 준비(배마다 태운 대원) → 시작 → 배 보내기 → 끝 */
export type LiveLoads = Record<string, Partial<Record<CrewKind, number>>>;
export const gameLivePirateStart = (stage: number, ships: string[], loads: LiveLoads) =>
  post<{ id: string; battle: GameBattle }>("/game/live/pirate/start", { stage, ships, loads }, GAME_TIMEOUT);
export const gameLiveRaidStart = (body: { target: string; ships: string[]; loads: LiveLoads; morale_id: string; answers: Record<string, string | number>; revenge: string | null }) =>
  post<{ id: string; battle: GameBattle }>("/game/live/raid/start", body, GAME_TIMEOUT);
export const gameLiveDeploy = (id: string, t: number, ship: number, y: number) =>
  post<{ id: string; battle: GameBattle }>("/game/live/deploy", { id, t, ship, y }, GAME_TIMEOUT);
export const gameLiveEnd = (id: string, t?: number) =>
  post<{ battle: GameBattle; state: GameState }>("/game/live/end", { id, t }, GAME_TIMEOUT);
/** 땅 전체 공격 (박사 승인 2026-12-20): 시작(배 + 데려갈 대원) → 내리기(0.4초 동안 모아 한 번에) → 끝은 gameLiveEnd */
export type LandDrop = { t: number; kind: CrewKind | "gun"; x: number; y: number };
export const gameLandPirateStart = (stage: number, ships: string[], crews: Partial<Record<CrewKind, number>>, testArmy?: TestArmy) =>
  post<{ id: string; battle: GameBattle }>("/game/land/pirate/start", { stage, ships, crews, ...(testArmy ? { test_army: testArmy } : {}) }, GAME_TIMEOUT);
export const gameLandRaidStart = (body: { target: string; ships: string[]; crews: Partial<Record<CrewKind, number>>; morale_id: string; answers: Record<string, string | number>; revenge: string | null }) =>
  post<{ id: string; battle: GameBattle; results?: unknown }>("/game/land/raid/start", body, GAME_TIMEOUT);
export const gameLandDrop = (id: string, drops: LandDrop[]) =>
  post<{ id: string; battle: GameBattle }>("/game/land/drop", { id, drops }, GAME_TIMEOUT);
/** G2c-1 바다 지도: 과정별 만·교육생 섬·해적 섬 (tier = 내 힘과 비교한 색깔) */
export type SeaTier = "easy" | "even" | "hard";
export type GameSea = {
  size: { w: number; h: number };
  /** done = 끝난 과정 (수료생 무리) */
  bays: { id: string; name: string; done?: boolean; x: number; y: number; r: number; lx: number; ly: number }[];
  islands: { id: string; name: string; course: string; x: number; y: number; hq: number; score: number; tier: SeaTier; me: boolean; same: boolean; attackable: boolean; shield?: number;
    /** 신입 보호·쉬는 중, 본관 레벨 차이로 공격 못 함 */
    protect?: "newbie" | "resting" | null; gap?: boolean;
    /** 수료생: 수료한 때 모습으로 유지 (공격받아도 잃는 것 없음) */
    grad?: boolean }[];
  pirates: { stage: number; x: number; y: number; stars: number; open: boolean; score: number; tier: SeaTier }[];
  me: { id: string; course: string; score: number };
  scouts: { used: number; max: number };
  same_course_ok: boolean;
  loot_pct: number;
  raid_open: boolean;
};
/** 정찰 결과 (정답률 배수는 안 옴) */
export type GameScout = {
  kind: "pirate" | "user";
  grad?: boolean;
  id: string;
  name?: string;
  stage?: number;
  hq: number;
  score: number;
  tier?: SeaTier;
  grid: { w: number; h: number; land?: number; sea?: number };
  buildings: { type: string; level: number; x: number; y: number; w: number; h: number }[];
  counts: Record<string, number>;
  loot: { steel: number; rods: number; tech?: number; fame?: number };
  loot_half?: boolean;
  stars?: number;
  expect?: number;
  ships?: number;
  same?: boolean;
  attackable?: boolean;
  raid_open?: boolean;
  block?: RaidBlock | null;
  block_info?: Record<string, number | string>;
  shield?: number;
  guards?: Partial<Record<CrewKind, number>>;
  tip: string;
  scouts: { used: number; max: number };
};
export const getSea = () => request<GameSea>("/game/sea", {}, GAME_TIMEOUT);
export const gameScout = (kind: "pirate" | "user", id: string) => post<GameScout>("/game/sea/scout", { kind, id }, GAME_TIMEOUT);
export const gameCrewTrainStart = (lang: string) => post<{ id: string; total: number; questions: GameExamQuestion[] }>("/game/crew/train/start", { lang }, GAME_TIMEOUT);
export const gameCrewTrainSubmit = (id: string, answers: Record<string, string | number>) =>
  post<{ right: number; total: number; unsure: number; results: GameExamResult["results"]; crews: GameCrews }>("/game/crew/train/submit", { id, answers }, GAME_TIMEOUT);
export const gameCrewHire = (kind: CrewKind, n: number) => post<{ crews: GameCrews }>("/game/crew/hire", { kind, n }, GAME_TIMEOUT);
export const getBattle = (id: string) => request<{ battle: GameBattle }>(`/game/battle/${id}`, {}, GAME_TIMEOUT);
export type GameTyphoon = { id: string; total: number; questions: GameExamQuestion[] };
export type GameTyphoonResult = {
  pct: number; wall_pct: number; quiz_pct: number; right: number; total: number; unsure: number;
  got: { steel: number; rods: number; tech: number }; results: GameExamResult["results"]; state: GameState;
};
export const gameTyphoonStart = (lang: string) => post<GameTyphoon>("/game/typhoon/start", { lang }, GAME_TIMEOUT);
export const gameTyphoonSubmit = (id: string, answers: Record<string, string | number>) =>
  post<GameTyphoonResult>("/game/typhoon/submit", { id, answers }, GAME_TIMEOUT);
export const gameWallsUpgrade = () => post<GameState>("/game/walls/upgrade", {}, GAME_TIMEOUT);
export const gameTutorial = (done: boolean) => post<GameState>("/game/tutorial", { done }, GAME_TIMEOUT);

/** 본관 승급 시험 문제 (답은 낸 뒤에만) */
export type GameExamQuestion = {
  id: string;
  kind: GameExamKind;
  unit_title: string;
  question: string;
  choices: string[];
  tr: { question: string; choices: string[] } | null;
};
export type GameExam = { id: string; target: number; pass: number; total: number; short_of: number; questions: GameExamQuestion[] };
export type GameExamResult = {
  passed: boolean;
  right: number;
  total: number;
  pass: number;
  unsure: number;
  target: number;
  results: { id: string; correct: boolean | null; feedback: string; correct_choice: number | null; model_answer: string; explanation: string }[];
  state: GameState;
};
export const gameExamStart = (lang: string) => post<GameExam>("/game/hq-exam/start", { lang }, GAME_TIMEOUT);
export const gameExamSubmit = (id: string, answers: Record<string, string | number>) =>
  post<GameExamResult>("/game/hq-exam/submit", { id, answers }, GAME_TIMEOUT);

/** 자재 조달: 게임 안에서 문제 풀어 강판·용접봉 벌기 */
export type GameSupply = {
  id: string;
  total: number;
  short_of: number;
  /** 새 OX 가 바닥나서 다른 종류(객관식·단답형)로 채웠으면 true */
  swapped?: boolean;
  steel: number;
  rods: number;
  done_today: number;
  /** 하루 최대 횟수 (0 = 무제한) */
  day_max: number;
  questions: GameExamQuestion[];
};
export type GameSupplyResult = {
  right: number;
  total: number;
  unsure: number;
  earn: { steel: number; rods: number };
  got: { steel: number; rods: number };
  /** 창고가 가득 차서 다 못 받았으면 true */
  full: boolean;
  results: GameExamResult["results"];
  state: GameState;
};
export const gameSupplyStart = (lang: string, unit = "") => post<GameSupply>("/game/supply/start", { lang, unit }, GAME_TIMEOUT);
export const gameSupplySubmit = (id: string, answers: Record<string, string | number>) =>
  post<GameSupplyResult>("/game/supply/submit", { id, answers }, GAME_TIMEOUT);

export type GameSettings = Record<string, number | boolean>;
/** 관리자: 게임 자원 지급 */
export type GamePlayer = { id: string; name: string; login_id: string; role: string };
export type GameGrantRes = "steel" | "rods" | "tech" | "passes" | "fame";
export type GamePlayerView = {
  player: GamePlayer;
  started: boolean;
  hq_level: number;
  resources: GameRes;
  caps: { steel: number; rods: number };
  grants: ({ at: string | null; by: string; memo: string } & Record<GameGrantRes, number>)[];
  /** 지급할 때 창고가 차서 못 들어간 양 (지급 응답에만) */
  dropped?: { steel: number; rods: number } | null;
};
export const getGamePlayers = (q: string) => request<{ players: GamePlayer[]; total: number }>(`/admin/game/players?q=${encodeURIComponent(q)}`);
export const getGamePlayer = (id: string) => request<GamePlayerView>(`/admin/game/player/${id}`);
export const gameGrant = (body: { user_id: string; memo: string } & Partial<Record<GameGrantRes, number>>) =>
  post<GamePlayerView>("/admin/game/grant", body);
/** 관리자: 회원 조선소를 본관 레벨에 맞춰 한 번에 맞추기 */
export type GamePresetPlan = {
  level: number;
  grid: number;
  buildings: Record<string, number>;
  short: Record<string, number>;
  weapons: Record<string, number>;
  ships: string[];
  crews: Partial<Record<CrewKind, number>>;
  homes: { rally: number; n: number };
};
export type GamePresetInfo = {
  plan: GamePresetPlan | null;
  log: { at: string | null; by: string; what: string; from: string }[];
  backup: { at: string | null; level: number } | null;
  /** 맞추기 응답에만: 창고 용량에 맞춰 바뀐 강판·용접봉 (+ 채움, − 덜어 냄) */
  filled?: { steel: number; rods: number };
};
export const getGamePreset = (id: string, level: number) => request<GamePresetInfo>(`/admin/game/preset/${id}?level=${level}`);
export const gamePreset = (id: string, level: number) => post<GamePresetInfo>("/admin/game/preset", { user_id: id, level }, GAME_TIMEOUT);
export const gamePresetUndo = (id: string) => post<GamePresetInfo>("/admin/game/preset/undo", { user_id: id, level: 0 }, GAME_TIMEOUT);
export const getGameSettings = () => request<{ settings: GameSettings; defaults: GameSettings; units?: string[]; defense?: string[] }>("/admin/game-settings");
export const putGameSettings = (s: GameSettings) =>
  request<{ settings: GameSettings; defaults: GameSettings }>("/admin/game-settings", {
    method: "PUT",
    headers: JSON_HEADERS,
    body: JSON.stringify(s),
  });

/** 교육생 홈 (디자인 3단계): 홈에 필요한 값 한 번에. 실패한 칸은 null */
export type StudentHome = {
  today: {
    daily: { done: number; total: number } | null;
    photo: boolean | null;
    yard: { done: number; total: number; claimed: boolean } | null;
    /** 오늘 할 일 3가지를 다 하면 조선소 보너스 (관리자가 끄면 null) */
    bonus?: {
      reward: { steel?: number; tech?: number };
      ready: boolean;
      claimed: boolean;
      /** 창고 남은 자리 */
      room?: { steel: number; rods: number } | null;
      /** 받을 때 창고가 차서 버려진 양 */
      dropped?: { steel: number; rods: number } | null;
    } | null;
  };
  practice: {
    photo_today: boolean;
    count: number;
    latest: { id: string; score: number; verdict: "pass" | "fail" | null; process: string | null; position: string | null; created_at: string } | null;
    recent: { id: string; score: number }[];
  } | null;
  study: { id: string; title: string; pages: number; page_offset: number; done_count: number; last_page: number | null; can_view: boolean } | null;
  yard: { started: false } | { started: true; hq_level: number; factory_on: boolean; todo_done: number; todo_total: number; todo_claimed: boolean } | null;
  news: {
    contest: { us: string; us_score: number; them: string | null; them_score: number | null; ends_at: string | null } | null;
    comments: { unread: number; items: { id: string; kind: string; submission_id: string | null; actor_name: string | null; body: string; created_at: string }[] } | null;
  };
};
export const getStudentHome = () => request<StudentHome>("/home", {}, BOARD_TIMEOUT);
export const claimHomeBonus = () => request<StudentHome>("/home/bonus", { method: "POST" }, BOARD_TIMEOUT);

/** 관리자 첫 화면 현황 숫자 (센 값이 없으면 null) */
export type BackupStatus = {
  state: "ok" | "failed" | "stale" | "none";
  last_ok_at: string | null;
  rows: number | null;
  new_photos: number | null;
  drive_free: number | null;
  note?: string;
  failed_at: string | null;
  verify_at: string | null;
  verify_ok: boolean | null;
  /** 사진 원본 구글 드라이브 보관: 마지막 옮기기·세어 보기 결과 (2026-12-09) */
  originals?: { at: string; ok: boolean; message: string } | null;
};
export type AdminOverview = {
  pending: number | null;
  analyses_today: number | null;
  tutor_today: number | null;
  reported: number | null;
  backup?: BackupStatus | null;
};
export const getAdminOverview = () => request<AdminOverview>("/admin/overview", {}, BOARD_TIMEOUT);

// ---- 설치용 앱 버전 (server/app_version.py) ----

export type AppVersionInfo = {
  latest_build: number;
  min_build: number;
  android_url: string;
  ios_url: string;
  page_url: string;
  notice: string;
};

/** 로그인 없이 부름. 서버가 잠들어 있으면 실패할 수 있어 짧게 기다린다 */
export function getAppVersion(): Promise<AppVersionInfo> {
  return request<AppVersionInfo>("/app/version", {}, 15000);
}

export function getAppVersionAdmin(): Promise<AppVersionInfo> {
  return request<AppVersionInfo>("/manage/app-version");
}

export function saveAppVersion(v: AppVersionInfo): Promise<AppVersionInfo> {
  return request<AppVersionInfo>("/manage/app-version", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(v),
  });
}
// ---- 평가 E1: 과정별 평가 항목(가중치) · 실습 평가 ----

export type EvalStatus = "pending" | "confirmed" | "excluded";
export type AssessKind = "theory" | "practice";
export type EvalState = "upcoming" | "open" | "ended";
export type PracticeEval = {
  id: string;
  item_id: string;
  course_id: string;
  work_type: "plate" | "pipe";
  process: string | null;
  position: string | null;
  material: string | null;
  starts_at: string;
  ends_at: string;
  max_tries: number;
  back_required: boolean;
  note: string;
  closed_at: string | null;
  state: EvalState;
  item_name?: string;
  weight?: number;
  /** 교육생: 남은 올리기 횟수 */
  tries_left?: number;
  /** 교사 목록: 올린 사람 수·확정한 사람 수·확인 기다리는 사진 수 */
  submitted?: number;
  confirmed?: number;
  waiting?: number;
};
export type AssessItem = { id: string; name: string; kind: AssessKind; weight: number; sort?: number; evals: PracticeEval[] };
export type CourseAssess = {
  course: { id: string; name: string };
  items: AssessItem[];
  weight_sum: number;
  student_count: number;
  can_edit: boolean;
  can_grade: boolean;
  reasons: string[];
};
export type EvalSub = {
  id: string;
  created_at: string;
  status: Status;
  specimen_no: string | null;
  eval_status: EvalStatus;
  ai_score: number | null;
  score: number | null;
  reasons: string[];
  note: string;
  has_back: boolean;
  /** 휴대폰에 보관했다가 마감 뒤에 도착한 사진 (찍은 시각은 마감 전) */
  late?: boolean;
  photo_url: string | null;
  photo_key: string | null;
};
export type EvalDetail = {
  eval: PracticeEval;
  students: ({ id: string; name: string; subs: EvalSub[]; best: number | null } & AvatarFields)[];
  can_grade: boolean;
  reasons: string[];
};
export type AssessSheet = {
  course: { id: string; name: string };
  items: { id: string; name: string; kind: AssessKind; weight: number }[];
  weight_sum: number;
  rows: { id: string; name: string; scores: Record<string, { score: number; source: string; note: string }>; total: number; missing: number }[];
  can_grade: boolean;
};
export type MyAssess = {
  courses: {
    course: { id: string; name: string };
    weight_sum: number;
    total: number;
    items: { id: string; name: string; kind: AssessKind; weight: number; score: number | null; applied: number | null; waiting: boolean }[];
  }[];
  open: PracticeEval[];
};
export type EvalOpenBody = {
  work_type: "plate" | "pipe";
  process: string | null;
  position: string | null;
  material: string | null;
  starts_at: string;
  ends_at: string;
  max_tries: number;
  back_required: boolean;
  note: string;
};

const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});
export const getOpenEvals = () => request<{ evals: PracticeEval[] }>("/assess/open");
export const getMyAssess = () => request<MyAssess>("/assess/me", {}, BOARD_TIMEOUT);
export const getCourseAssess = (cid: string) => request<CourseAssess>(`/assess/courses/${cid}`, {}, BOARD_TIMEOUT);
export const saveAssessItems = (cid: string, items: { id?: string; name: string; kind: AssessKind; weight: number }[]) =>
  request<CourseAssess>(`/assess/courses/${cid}/items`, jsonInit("PUT", { items }), BOARD_TIMEOUT);
export const openPracticeEval = (itemId: string, body: EvalOpenBody) =>
  request<PracticeEval>(`/assess/items/${itemId}/evals`, jsonInit("POST", body));
export const patchPracticeEval = (eid: string, body: { ends_at?: string; close?: boolean }) =>
  request<PracticeEval>(`/assess/evals/${eid}`, jsonInit("PATCH", body));
export const deletePracticeEval = (eid: string) => request<{ ok: boolean }>(`/assess/evals/${eid}`, { method: "DELETE" });
export const getEvalDetail = (eid: string) => request<EvalDetail>(`/assess/evals/${eid}`, {}, BOARD_TIMEOUT);
export const gradeEvalSub = (sid: string, body: { action: "confirm" | "exclude" | "reopen"; score?: number; reasons?: string[]; note?: string }) =>
  request<{ ok: boolean; eval_status: EvalStatus; item_score: number | null }>(`/assess/submissions/${sid}/grade`, jsonInit("POST", body));
export const getAssessSheet = (cid: string) => request<AssessSheet>(`/assess/courses/${cid}/sheet`, {}, BOARD_TIMEOUT);
export const putAssessScore = (itemId: string, uid: string, score: number | null, note = "") =>
  request<{ ok: boolean }>(`/assess/items/${itemId}/scores/${uid}`, jsonInit("PUT", { score, note }));

// ---- 평가 E2: 이론 시험 출제·검토 (교사·시스템관리자만, 문제·정답은 교육생에게 안 감) ----
export type ExamKind = "ox" | "mc" | "word" | "short";
export type ExamDiff = "easy" | "normal" | "hard";
export type ExamStatus = "draft" | "generating" | "review" | "locked";
export type ExamFlag = "two_answers" | "no_source" | "leak" | "long_answer" | "near_bank";
export type KindMap = Record<ExamKind, number>;
export type ExamUnit = { key: string; title: string; start: number; end: number };
export type ExamSummary = {
  id: string;
  title: string;
  status: ExamStatus;
  item_id: string | null;
  item_name: string | null;
  exam_at: string | null;
  room: string;
  minutes: number;
  pass_score: number;
  target: number;
  target_points: number;
  question_count: number;
  checked: number;
  gen_done: number;
  gen_total: number;
  gen_error: string;
  /** 재시험이면 원래 시험 id, 볼 수 있는 교육생 수 (예전 서버엔 없음) */
  retake_of?: string | null;
  targets_n?: number;
};
export type CourseExams = {
  course: { id: string; name: string };
  can_grade: boolean;
  exams: ExamSummary[];
  theory_items: { id: string; name: string; weight: number }[];
  books: { id: string; title: string; is_current: boolean; units: ExamUnit[] }[];
  defaults: { counts: KindMap; points: KindMap; difficulty: Record<ExamDiff, number>; minutes: number; pass_score: number; bank_percent: number };
};
export type RubricItem = { point: string; score: number };
export type ExamQuestion = {
  id: string;
  sort: number;
  kind: ExamKind;
  question: string;
  choices: string[];
  answer: number | null;
  model_answer: string;
  accept: string[];
  rubric: RubricItem[];
  explanation: string;
  page: number | null;
  unit_key: string;
  unit_title: string;
  difficulty: ExamDiff;
  source: "ai" | "bank" | "teacher";
  flags: ExamFlag[];
  checked: boolean;
  checked_at: string | null;
  /** 문제 은행으로 보냄 */
  exported?: boolean;
};
export type ExamDetail = {
  exam: ExamSummary & {
    course_id: string;
    course_name: string;
    book_id: string | null;
    book_title: string | null;
    units: ExamUnit[];
    counts: KindMap;
    points: KindMap;
    difficulty: Record<ExamDiff, number>;
    bank_percent: number;
    weak_focus: boolean;
    lesson_note: string;
    locked_at: string | null;
    forms_ready: boolean;
    theory_items: { id: string; name: string; weight: number }[];
    /** 평가 7단계 (예전 서버엔 없음) */
    retake?: { id: string; title: string; item_name: string | null; pass_score: number } | null;
    target_names?: string[];
    retakes?: { id: string; title: string; status: ExamStatus; n: number }[];
    done?: boolean;
    app_status?: "closed" | "open" | "ended";
    allow_translate?: boolean;
    translate_on?: boolean;
    /** 틀린 개념 복습: 반에서 많이 틀린 장 (시험을 치른 뒤) */
    review?: ExamReview | null;
  };
  questions: ExamQuestion[];
  stats: {
    by_kind: Record<ExamKind, { have: number; target: number }>;
    by_diff: Record<ExamDiff, { have: number; pct: number; target_pct: number }>;
    units: { key: string; title: string; have: number; wrong_pct: number | null; tries: number }[];
    points: number;
    flagged: number;
  };
  changes: { id: string; action: "edit" | "lock" | "unlock"; at: string; by: string; no: number | null }[];
};
export type ExamBody = Partial<{
  title: string;
  item_id: string;
  book_id: string;
  units: string[];
  counts: KindMap;
  points: KindMap;
  minutes: number;
  pass_score: number;
  difficulty: Record<ExamDiff, number>;
  bank_percent: number;
  weak_focus: boolean;
  lesson_note: string;
  exam_at: string;
  room: string;
}>;
export type QuestionBody = Pick<ExamQuestion, "kind" | "question" | "choices" | "answer" | "model_answer" | "accept" | "rubric" | "explanation" | "page" | "difficulty" | "unit_key">;

export const getCourseExams = (cid: string) => request<CourseExams>(`/exams/courses/${cid}`, {}, BOARD_TIMEOUT);
export const makeExamPresets = (cid: string) => request<{ created: number }>(`/exams/courses/${cid}/presets`, { method: "POST" });
export const createExam = (cid: string, body: ExamBody) => request<{ id: string }>(`/exams/courses/${cid}`, jsonInit("POST", body));
export const updateExam = (eid: string, body: ExamBody) => request<{ ok: boolean }>(`/exams/${eid}`, jsonInit("PATCH", body));
export const deleteExam = (eid: string) => request<{ ok: boolean }>(`/exams/${eid}`, { method: "DELETE" });
export const getExam = (eid: string) => request<ExamDetail>(`/exams/${eid}`, {}, BOARD_TIMEOUT);
/** 평가표 항목 연결·바꾸기 (시험 뒤에도 가능, 낸 점수를 옮김). 빈 글자 = 연결 끊기 */
export const linkExamItem = (eid: string, itemId: string) =>
  request<{ ok: boolean; moved: number }>(`/exams/${eid}/item`, jsonInit("POST", { item_id: itemId }));
export const generateExam = (eid: string, replace = false) => request<{ ok: boolean }>(`/exams/${eid}/generate`, jsonInit("POST", { replace }));
export const addExamQuestion = (eid: string, body: QuestionBody) => request<{ id: string }>(`/exams/${eid}/questions`, jsonInit("POST", body));
export const editExamQuestion = (eid: string, qid: string, body: QuestionBody) =>
  request<{ ok: boolean }>(`/exams/${eid}/questions/${qid}`, jsonInit("PUT", body));
export const deleteExamQuestion = (eid: string, qid: string) => request<{ ok: boolean }>(`/exams/${eid}/questions/${qid}`, { method: "DELETE" });
export const checkExamQuestion = (eid: string, qid: string, checked: boolean) =>
  request<{ ok: boolean }>(`/exams/${eid}/questions/${qid}/check`, jsonInit("POST", { checked }));
export const checkExamQuestions = (eid: string, ids: string[], checked = true) =>
  request<{ done: number; skipped: string[] }>(`/exams/${eid}/questions/check-many`, jsonInit("POST", { ids, checked }));
export const regenExamQuestion = (eid: string, qid: string) =>
  request<{ ok: boolean }>(`/exams/${eid}/questions/${qid}/regenerate`, { method: "POST" }, 260000);
export const bankExamQuestion = (eid: string, qid: string) => request<{ ok: boolean }>(`/exams/${eid}/questions/${qid}/bank`, { method: "POST" }, BOARD_TIMEOUT);
export const getExamPage = (eid: string, page: number) =>
  request<{ page: number; url: string | null; width: number; height: number }>(`/exams/${eid}/page/${page}`);
export const lockExam = (eid: string) => request<{ ok: boolean }>(`/exams/${eid}/lock`, { method: "POST" });
export const unlockExam = (eid: string) => request<{ ok: boolean }>(`/exams/${eid}/unlock`, { method: "POST" });

// ---- 평가 E3: 종이 시험 (내려받기 링크 + 종이 점수 입력) ----
export type PaperDoc = "questions" | "answers" | "key";
export type PaperLink = { doc: PaperDoc; form: "A" | "B" | null; fmt: "docx" | "pdf"; path: string };
export type ResultQuestion = {
  no: number;
  id: string;
  kind: ExamKind;
  points: number;
  answer: number | null;
  choices: string[];
  question: string;
  model_answer: string;
  accept: string[];
  rubric: RubricItem[];
};
export type ExamResult = {
  form: "A" | "B";
  absent: boolean;
  answers: Record<string, number | string>;
  marks: Record<string, number>;
  raw_score: number;
  score: number | null;
  mode: "paper" | "app";
  /** 앱 응시는 제출했을 때만 true (종이는 항상 true) */
  submitted: boolean;
  /** 교사가 확정(저장)했는지 */
  graded: boolean;
  /** 서술형 AI 예비 점수 (참고용) */
  ai_marks: Record<string, { score: number; reason: string }>;
};
export type ExamResults = {
  exam: {
    id: string;
    title: string;
    course_name: string;
    max_score: number;
    pass_score: number;
    item_id: string | null;
    results_open: boolean;
    has_short: boolean;
    /** 관리자 설정에서 서술형 AI 예비 채점을 켰는지 */
    ai_enabled: boolean;
    ai_status: "idle" | "running" | "done";
    ai_done: number;
    ai_total: number;
    ai_error: string;
    app_status: "closed" | "open" | "ended";
  };
  forms: { A: ResultQuestion[]; B: ResultQuestion[] };
  students: { id: string; name: string; result: ExamResult | null }[];
};
export const getPaperLinks = (eid: string) => request<{ links: PaperLink[]; expires_at: number }>(`/exams/${eid}/paper-links`, { method: "POST" });
export const getExamResults = (eid: string) => request<ExamResults>(`/exams/${eid}/results`, {}, BOARD_TIMEOUT);
export const saveExamResult = (
  eid: string,
  uid: string,
  body: { form: "A" | "B"; absent: boolean; answers: Record<string, number | string>; marks: Record<string, number | null> },
) => request<{ marks: Record<string, number>; raw_score: number; max_score: number; score: number | null }>(`/exams/${eid}/results/${uid}`, jsonInit("PUT", body));

// ---- 평가 E4: 앱으로 시험 보기 ----
export type AppExamState = "none" | "doing" | "done" | "paper";
export type MyExam = { id: string; title: string; minutes: number; ends_at: string; now: string; state: AppExamState };
export type AppPaper = {
  exam: { id: string; title: string; minutes: number; form: "A" | "B"; ends_at: string | null; now: string; submitted: boolean; open: boolean; max_score: number; can_translate?: boolean };
  questions: { no: number; id: string; kind: ExamKind; points: number; question: string; choices: string[] }[];
  answers: Record<string, number | string>;
};
export type AppMonitor = {
  exam: { id: string; title: string; minutes: number; app_status: "closed" | "open" | "ended"; app_code: string | null; ends_at: string | null; now: string; total: number; has_short: boolean };
  students: {
    id: string;
    name: string;
    state: AppExamState;
    form: "A" | "B" | null;
    answered: number;
    leaves: number;
    seen_at: string | null;
    started_at: string | null;
    submitted_at: string | null;
    score: number | null;
    to_mark: number;
  }[];
};
/** 시험 중 번역 보기: 내 형의 보기 순서대로 (정답·해설 없음). 처음 한 명은 AI가 만드는 동안 기다림 */
export const getAppTranslation = (eid: string, lang: string) =>
  request<{ lang: string; items: Record<string, { question: string; choices: string[] }>; missing: number }>(`/exams/${eid}/app/translation?lang=${lang}`, {}, 120000);
export type RetakeCandidate = { id: string; name: string; state: "passed" | "failed" | "absent" | "none"; score: number | null };
export const getRetakeCandidates = (eid: string) =>
  request<{ exam: { id: string; title: string; pass_score: number }; students: RetakeCandidate[] }>(`/exams/${eid}/retake-candidates`, {}, BOARD_TIMEOUT);
export const makeRetake = (eid: string, userIds: string[]) =>
  request<{ ok: boolean; id: string; title: string; n: number }>(`/exams/${eid}/retake`, jsonInit("POST", { user_ids: userIds }));
export const examToBank = (eid: string, questionIds: string[]) =>
  request<{ ok: boolean; added: number; skipped: number }>(`/exams/${eid}/to-bank`, jsonInit("POST", { question_ids: questionIds }));
export const setExamTranslate = (eid: string, allow: boolean) => request<{ ok: boolean; allow: boolean }>(`/exams/${eid}/translate`, jsonInit("POST", { allow }));
export const getMyExams = () => request<{ exams: MyExam[] }>("/exams/me", {}, BOARD_TIMEOUT);
export const enterAppExam = (eid: string, code: string) => request<AppPaper>(`/exams/${eid}/app/enter`, jsonInit("POST", { code }), BOARD_TIMEOUT);
export const getAppExam = (eid: string) => request<AppPaper>(`/exams/${eid}/app/me`, {}, BOARD_TIMEOUT);
export const saveAppAnswers = (eid: string, answers: Record<string, number | string | null>) =>
  request<{ ok: boolean; saved_at: string }>(`/exams/${eid}/app/answers`, jsonInit("PUT", { answers }));
export const appExamEvent = (eid: string, kind: "leave" | "back") => request<{ ok: boolean }>(`/exams/${eid}/app/event`, jsonInit("POST", { kind }));
export const submitAppExam = (eid: string, answers: Record<string, number | string | null>) =>
  request<{ ok: boolean; already?: boolean }>(`/exams/${eid}/app/submit`, jsonInit("POST", { answers }), BOARD_TIMEOUT);
export const startAppExam = (eid: string, minutes?: number) => request<{ ok: boolean; code: string }>(`/exams/${eid}/app/start`, jsonInit("POST", { minutes }));
export const extendAppExam = (eid: string, minutes: number) => request<{ ok: boolean; ends_at: string }>(`/exams/${eid}/app/extend`, jsonInit("POST", { minutes }));
export const endAppExam = (eid: string) => request<{ ok: boolean }>(`/exams/${eid}/app/end`, { method: "POST" }, BOARD_TIMEOUT);
export const getAppMonitor = (eid: string) => request<AppMonitor>(`/exams/${eid}/app/monitor`, {}, BOARD_TIMEOUT);

// ---- 평가 E5: 채점·결과 공개·성적표 ----
export type ReportLink = { fmt: "xlsx" | "pdf"; path: string };
export type MyExamResult = {
  id: string; title: string; absent: boolean; score: number | null; raw_score: number; max_score: number;
  pass_score: number; passed: boolean; opened_at: string | null;
};
export type MyExamDetail = {
  exam: { id: string; title: string; form: "A" | "B"; mode: "paper" | "app"; absent: boolean; score: number | null; raw_score: number; max_score: number; pass_score: number; passed: boolean };
  questions: {
    no: number; id: string; kind: ExamKind; question: string; choices: string[]; points: number; got: number; correct: boolean;
    mine: number | string | null; answer: number | null; model_answer: string; accept: string[]; rubric: RubricItem[];
    explanation: string; page: number | null;
  }[];
};
export const aiMarkExam = (eid: string, redo = false) => request<{ ok: boolean }>(`/exams/${eid}/ai-mark`, jsonInit("POST", { redo }));
export const acceptAiMarks = (eid: string) =>
  request<{ ok: boolean; accepted: number; left: number }>(`/exams/${eid}/ai-mark/accept`, { method: "POST" }, BOARD_TIMEOUT);
export const setResultsOpen = (eid: string, open: boolean) =>
  request<{ ok: boolean; results_open: boolean }>(`/exams/${eid}/results-open`, jsonInit("POST", { open }));
export const getMyExamResults = () => request<{ exams: MyExamResult[] }>("/exams/my-results", {}, BOARD_TIMEOUT);
export const getMyExamResult = (eid: string) => request<MyExamDetail>(`/exams/${eid}/my-result`, {}, BOARD_TIMEOUT);
export const getExamReportLinks = (eid: string) => request<{ links: ReportLink[]; expires_at: number }>(`/exams/${eid}/report-links`, { method: "POST" });
export const getCourseReportLinks = (cid: string) =>
  request<{ links: ReportLink[]; expires_at: number }>(`/assess/courses/${cid}/report-links`, { method: "POST" });

// ---- 평가 E6: 과정 종합 결과 평가표 ----
export type FinalStatus = "none" | "draft" | "confirmed";
export type FinalList = {
  course: { id: string; name: string; active: boolean };
  can_edit: boolean;
  ai_enabled: boolean;
  weight_sum: number;
  item_count: number;
  bulk: { running: boolean; done: number; total: number; error: string } | null;
  students: { id: string; name: string; total: number; missing: number; rank: number; status: FinalStatus }[];
};
export type FinalOpinion = { status: FinalStatus; ai_text: string; ai_at: string | null; opinion: string; confirmed_at: string | null; updated_at: string | null };
export type FinalGlance = { key: "total" | "theory" | "practice" | "photo" | "daily" | "live"; value: number | null; unit: string; avg?: number | null };
export type FinalStudent = {
  course: { id: string; name: string };
  student: { id: string; name: string; login_id: string };
  period: { from: string | null; to: string | null };
  items: { name: string; kind: "theory" | "practice"; weight: number; score: number | null; reflected: number | null }[];
  total: number;
  missing: number;
  rank: number | null;
  class_n: number;
  weight_sum: number;
  theory: { title: string; date: string; score: number | null; absent: boolean; passed: boolean }[];
  practice: { title: string; date: string; score: number; specimen: string; kind: string }[];
  photos: {
    n: number; avg: number | null; best: { score: number; date: string; kind: string } | null;
    first_avg: number | null; last_avg: number | null;
    trend: { week: string; n: number; avg: number | null }[];
    by_kind: { name: string; n: number; avg: number }[];
  };
  daily: { n: number; days: number; rate: number | null };
  live: { n: number; rate: number | null };
  tutor: { n: number };
  weak: { unit: string; n: number; rate: number }[];
  active_days: number;
  class_avg: number | null;
  /** 한눈에 보기 막대 (예전 서버엔 없음) */
  glance?: FinalGlance[];
  opinion: FinalOpinion;
  can_edit: boolean;
  ai_enabled: boolean;
};
export const getFinalList = (cid: string) => request<FinalList>(`/final/courses/${cid}`, {}, BOARD_TIMEOUT);
export const getFinalStudent = (cid: string, uid: string) => request<FinalStudent>(`/final/courses/${cid}/students/${uid}`, {}, BOARD_TIMEOUT);
export const finalAiOne = (cid: string, uid: string) => request<FinalOpinion>(`/final/courses/${cid}/students/${uid}/ai`, { method: "POST" }, 120000);
export const finalAiAll = (cid: string) => request<{ ok: boolean; total: number }>(`/final/courses/${cid}/ai-all`, { method: "POST" });
export const saveFinalOpinion = (cid: string, uid: string, opinion: string, confirm?: boolean) =>
  request<FinalOpinion>(`/final/courses/${cid}/students/${uid}/opinion`, jsonInit("PUT", { opinion, confirm: confirm ?? null }));
/** uid 가 있으면 그 교육생 PDF, 없으면 반 전체 ZIP (10분 링크) */
export const getFinalLink = (cid: string, uid?: string) =>
  request<{ fmt: "pdf" | "zip"; path: string }>(`/final/courses/${cid}/links${uid ? `?uid=${uid}` : ""}`, { method: "POST" }, BOARD_TIMEOUT);

// ---- 설치용 앱 2단계: 휴대폰 알림 ----

export type PushSettings = { live_ox: boolean; daily: boolean; launch: boolean; lesson_summary: boolean; photo_done?: boolean; signup?: boolean; daily_time: string; devices?: number };
export const savePushToken = (token: string, platform: string, lang: string) =>
  request<{ ok: boolean }>("/push/token", jsonInit("POST", { token, platform, lang }), 15000);
export const removePushToken = (token: string) =>
  request<{ ok: boolean }>("/push/token/remove", jsonInit("POST", { token }), 8000);
export const getPushSettings = () => request<PushSettings>("/manage/push");
export const savePushSettings = (v: PushSettings) => request<PushSettings>("/manage/push", jsonInit("PUT", v));
export const testPush = () => request<{ sent: number }>("/manage/push/test", { method: "POST" });

// ---- 수업 듣기 웰디 1번: 받아쓰기와 수업 기록 ----

export type Lesson = {
  id: string;
  /** 회의 듣기면 "meeting" */
  kind?: "lesson" | "meeting";
  course_id: string;
  course_name: string;
  teacher_id: string | null;
  started_at: string;
  ended_at: string | null;
  /** 실제로 들은 시간(초) */
  seconds: number;
  /** 받아쓴 문장 수 */
  lines: number;
  /** 지금 듣는 중 */
  live: boolean;
  /** 지난 수업 목록에서만: 요약을 만들었는지("draft" = 아직 안 보냄, "sent" = 보냄) */
  summary?: "draft" | "sent" | null;
  /** 지난 수업 목록에서만: 헷갈린 것 보고를 만들었는지 */
  report?: boolean;
};
export type LessonLine = {
  seq: number;
  at_s: number;
  speaker: string;
  text: string;
  /** 회의: 고친 줄의 원래 받아쓴 글 ([원래대로]) */
  orig_text?: string | null;
  /** 회의: 받아쓰기 서비스가 자신 없다고 한 단어 (점선 표시) */
  unsure?: string[];
};
/** 받아쓰기 서비스 연결 정보: 주소, 연결을 열 때 보낼 임시 열쇠(key), 맨 처음 보낼 설정.
 * config 의 api_key 는 옛 방식(2027-01-15 까지)용이라 앱은 보내지 않는다. */
export type LessonStt = { url: string; key?: string; config: Record<string, unknown> };
export type LessonConfig = {
  on: boolean;
  can: boolean;
  /** left_s = 이번 달 남은 시간(초), null 이면 한도 없음 */
  courses: { id: string; name: string; used_s: number; left_s: number | null }[];
  keep_days?: number;
  /** 수업 요약 만들기를 쓸 수 있는가 (관리자 설정) */
  summary?: boolean;
  /** 교실 화면 자막을 쓸 수 있는가 (관리자 설정) */
  caption?: boolean;
  /** 수업 요약 복습 문제를 쓸 수 있는가 (관리자 설정) */
  quiz?: boolean;
  /** 교사용 헷갈린 것 보고를 쓸 수 있는가 (관리자 설정) */
  report?: boolean;
  /** 끝나지 않은 내 수업 */
  active: Lesson | null;
};
/** caption = 교실 화면 자막, caption_rt = 실시간으로 번역할 언어 수 (0~5, 넘는 언어는 문장마다 번역) */
export type LessonSettings = { on: boolean; summary: boolean; keep_days: number; month_hours: number; terms: string; caption: boolean; caption_rt: number; caption_phone: boolean; quiz: boolean; quiz_ox: number; quiz_mc: number; quiz_word: number; quiz_short: number; report: boolean; full: boolean };
export type LessonSettingsInfo = LessonSettings & {
  quiz_max: KindCounts;
  quiz_total_max: number;
  has_key: boolean;
  month_used_s: number;
  month_lessons: number;
  base_terms: number;
  book_terms: number;
};

export const getLessonConfig = () => request<LessonConfig>("/lessons/config");
export const startLesson = (course_id: string, lang: string) =>
  request<{ lesson: Lesson; stt: LessonStt }>("/lessons/start", jsonInit("POST", { course_id, lang }));
/** tr = 이 연결로 실시간 번역할 언어 (교실 화면 자막, 연결 하나에 언어 하나) */
export const getLessonKey = (id: string, lang: string, tr = "") =>
  request<{ stt: LessonStt }>(`/lessons/${id}/key`, jsonInit("POST", { lang, tr }));
// 교실 화면 자막: 자막 코드 받기, 1초쯤마다 새 글 보내기 (rt = 휴대폰이 실시간 번역 연결을 열 언어들)
export type CaptionPart = { add: string; partial: string };
export const openLessonCaption = (id: string, code = "") =>
  request<{ code: string }>(`/lessons/${id}/caption`, jsonInit("POST", { code }), 10000);
export const pushLessonCaption = (id: string, code: string, seq: number, ko: CaptionPart, tr: Record<string, CaptionPart>) =>
  request<{ ack: number; watching: boolean; rt: string[]; phones?: number }>(`/lessons/${id}/caption/push`, jsonInit("POST", { code, seq, ko, tr }), 6000);
// 용접 용어집 (관리자): ai = AI 가 채워서 아직 확인 전인 언어
export type GlossaryItem = { ko: string; tr: Record<string, string>; ai: string[] };
export type GlossaryInfo = { items: GlossaryItem[]; langs: string[]; max: number; ai_on: boolean };
export const getGlossary = () => request<GlossaryInfo>("/manage/glossary");
export const saveGlossary = (items: GlossaryItem[]) => request<GlossaryInfo>("/manage/glossary", jsonInit("PUT", { items }), 20000);
export const fillGlossary = () => request<GlossaryInfo & { filled: number }>("/manage/glossary/fill", { method: "POST" }, 150000);
/** 교실 PC 에서 여는 자막 주소. 회사 PC는 github.io 가 막혀서 앱 서버 주소로 연다 (같은 페이지가 github.io 에도 있음) */
export const CAPTION_URL = "ai-wep-server.onrender.com/web/caption";
/** 교육생 휴대폰 자막: 자기 언어 한 가지만, 지난번 뒤로 늘어난 글만 받는다 (로그인 확인 없이 코드로, 2초마다) */
export type CaptionStream = { text: string; n: number; partial: string; mode: "ko" | "rt" | "slow"; delta?: boolean; off?: number };
export type CaptionRead = { status: "live" | "paused" | "ended"; course: string; streams: Record<string, CaptionStream> };
export async function readClassCaption(code: string, lang: string, since: Record<string, number>, phone: string): Promise<CaptionRead | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6000);
  try {
    const q = `langs=${lang === "ko" ? "" : lang}&phone=${phone}&since=${Object.entries(since).map(([k, v]) => `${k}:${v}`).join(",")}`;
    const res = await fetch(`${API_URL}/caption/${code}?${q}`, { signal: ctrl.signal, cache: "no-store" });
    if (res.status === 404) return null; // 수업이 끝나 코드가 없어짐
    if (!res.ok) throw new Error(String(res.status));
    return (await res.json()) as CaptionRead;
  } finally {
    clearTimeout(timer);
  }
}
/** "이 부분 모르겠어요": 방금 선생님이 한 말을 모르겠다고 표시 (10초에 한 번, again = 방금 이미 표시함) */
export const markClassCaption = (code: string) => request<{ ok: boolean; again?: boolean }>("/class-captions/mark", jsonInit("POST", { code }), 8000);
/** 지난 문장에 "모르겠어요": 수업 중이면 code, 지난 수업이면 lesson_id. offset = 그 언어 글에서 문장이 시작하는 글자 위치 (again = 이미 표시한 곳) */
export const markCaptionAt = (b: { code?: string; lesson_id?: string; lang: string; offset: number }) =>
  request<{ ok: boolean; again?: boolean }>("/class-captions/mark-at", jsonInit("POST", b), 10000);
/** 지난 수업 자막 (langs = 번역 글이 남아 있는 언어) */
export type PastCaption = { id: string; course_name: string; started_at: string; seconds: number; langs: string[] };
export type PastCaptionText = { lesson: Omit<PastCaption, "langs">; ko: string; tr: string; lang: string };
export const getPastCaptions = () => request<{ lessons: PastCaption[] }>("/class-captions", {}, 15000);
export const getPastCaption = (id: string, lang: string) => request<PastCaptionText>(`/class-captions/${id}?lang=${lang}`, {}, 20000);
/** 교사: 수업에서 교육생들이 모르겠다고 표시한 부분 (count = 누른 교육생 수) */
export type LessonMark = { at_s: number; ko: string; count: number };
export const getLessonMarks = (id: string) => request<{ marks: LessonMark[]; students: number }>(`/lessons/${id}/marks`, {}, 15000);
// 앱 설치 페이지 (안드로이드 설치 파일 + 아이폰 웹 버전 안내)
export const INSTALL_URL = "https://gmrfyd912.github.io/ai-wep/";
// PC용 투명 자막 프로그램(윈도우) 받는 곳
export const CAPTION_PC_URL = "ai-wep-server.onrender.com/web/caption/pc";
export const sendLessonLines = (id: string, lines: LessonLine[], seconds: number) =>
  request<{ saved: number; over: boolean }>(`/lessons/${id}/lines`, jsonInit("POST", { lines, seconds }), 15000);
export const endLesson = (id: string, seconds: number) => request<Lesson>(`/lessons/${id}/end`, jsonInit("POST", { seconds }));
export const getLessons = (courseId?: string) =>
  request<{ lessons: Lesson[]; keep_days: number }>(`/lessons${courseId ? `?course_id=${courseId}` : ""}`);
export const getLessonLive = () => request<{ live: boolean; course_name?: string }>("/lessons/live-now", {}, 10000);
export const getLesson = (id: string) => request<{ lesson: Lesson; lines: LessonLine[] }>(`/lessons/${id}`);
export const deleteLesson = (id: string) => request<{ ok: boolean }>(`/lessons/${id}`, { method: "DELETE" });
export const getLessonSettings = () => request<LessonSettingsInfo>("/manage/lessons");
export const saveLessonSettings = (v: LessonSettings) => request<LessonSettings>("/manage/lessons", jsonInit("PUT", v));

// ---- 회의 듣기 모드: 받아쓰기는 수업 듣기와 같은 길, 끝나면 보고서 ----

export type MeetingInfo = { title: string; place: string; attendees: string[] };
export type Meeting = Lesson & MeetingInfo & { has_report: boolean; report_title: string; text_edited_at?: string | null };
export type MeetingAction = { task: string; owner: string; due: string };
export type MeetingReport = {
  title: string;
  purpose: string;
  attendees: string[];
  agenda: { title: string; points: string[] }[];
  decisions: string[];
  actions: MeetingAction[];
  next: string;
  pending: string[];
  made_at?: string | null;
};
/** left_s = 이번 달 남은 회의 시간(초), null 이면 한도 없음 */
export type MeetingConfig = { on: boolean; can: boolean; month_hours?: number; left_s?: number | null; active: Meeting | null };
export type MeetingSettings = { on: boolean; month_hours: number };
export const getMeetingConfig = () => request<MeetingConfig>("/meetings/config");
export const startMeeting = (info: MeetingInfo, lang: string) =>
  request<{ lesson: Meeting; stt: LessonStt }>("/meetings/start", jsonInit("POST", { ...info, lang }));
export const saveMeetingInfo = (id: string, info: MeetingInfo) => request<Meeting>(`/meetings/${id}/info`, jsonInit("PUT", info));
export const getMeetings = () => request<{ meetings: Meeting[] }>("/meetings");
export const getMeeting = (id: string) => request<{ meeting: Meeting; lines: LessonLine[]; report: MeetingReport | null }>(`/meetings/${id}`);
export const deleteMeeting = (id: string) => request<{ ok: boolean }>(`/meetings/${id}`, { method: "DELETE" });
/** 보고서 만들기: 긴 회의는 몇 분 걸릴 수 있다 */
export const makeMeetingReport = (id: string) => request<{ report: MeetingReport; meeting: Meeting }>(`/meetings/${id}/report`, { method: "POST" }, 300000);
export const saveMeetingReport = (id: string, r: MeetingReport) => request<{ report: MeetingReport }>(`/meetings/${id}/report`, jsonInit("PUT", r));
export const getMeetingPdfLink = (id: string) => request<{ path: string; expires_at: number }>(`/meetings/${id}/links`, { method: "POST" });
// 회의 받아쓰기 틀린 단어 고치기 + 회의 단어장
export type WordPair = { heard: string; fixed: string };
export type WordSuggest = { book: { text: string; before: boolean; times: number }[]; ai: { text: string; why: string }[]; ai_failed: boolean };
export const getMeetingWords = () => request<{ words: WordPair[] }>("/meetings-words");
export const suggestMeetingWord = (id: string, b: { pick: string; line: string; before: string[]; after: string[] }) =>
  request<WordSuggest>(`/meetings/${id}/suggest`, jsonInit("POST", b), 30000);
export type LineFix = { seq: number; at_s?: number; speaker?: string; text?: string; orig?: string; heard?: string; fixed?: string; restore?: boolean };
export const fixMeetingLine = (id: string, b: LineFix) =>
  request<{ text: string; orig_text: string | null }>(`/meetings/${id}/fix`, jsonInit("POST", b));
export const replaceMeetingWord = (id: string, heard: string, fixed: string) =>
  request<{ changed: number }>(`/meetings/${id}/replace`, jsonInit("POST", { heard, fixed }));
export type MeetingWord = WordPair & { id: string; count: number; updated_at: string };
export const getManageWords = () => request<{ words: MeetingWord[] }>("/manage/meeting-words");
export const addManageWord = (w: WordPair) => request<{ word: MeetingWord }>("/manage/meeting-words", jsonInit("POST", w));
export const editManageWord = (id: string, w: WordPair) => request<{ ok: boolean }>(`/manage/meeting-words/${id}`, jsonInit("PUT", w));
export const deleteManageWord = (id: string) => request<{ ok: boolean }>(`/manage/meeting-words/${id}`, { method: "DELETE" });
export const getMeetingSettings = () => request<MeetingSettings & { month_used_s: number; month_meetings: number }>("/manage/meetings");
export const saveMeetingSettings = (v: MeetingSettings) => request<MeetingSettings>("/manage/meetings", jsonInit("PUT", v));

// ---- 관리자 비용 사용 화면 (2026-12-11) ----

export type CostKind = "ai" | "stt" | "vision" | "fixed";
export type CostKinds = Record<CostKind, number>;
export type CostRow = { key: string; krw: number; cum: number; kinds: CostKinds };
export type CostFree =
  | { key: "files" | "db"; used: number; limit: number; unit: "bytes" }
  | { key: "vision"; calls: number; used: number | null; limit: number; unit: "credits" }
  | { key: "stt"; lesson_s: number; meeting_s: number; caption_s: number; unit: "seconds" };
export type CostOverview = {
  ready: boolean;
  since?: string | null;
  today?: string;
  tab?: "day" | "month" | "year";
  month?: string;
  year?: string;
  months?: string[];
  years?: string[];
  usd_krw?: number;
  summary?: { today: number; month: number; year: number; forecast: number; budget_krw: number; budget_pct: number | null };
  rows?: CostRow[];
  free?: CostFree[];
  unknown_models?: string[];
};
export type CostItem = {
  kind: Exclude<CostKind, "fixed">;
  model: string;
  calls: number;
  in_tok: number;
  out_tok: number;
  units: number;
  krw: number;
  known: boolean;
  exact: boolean;
  features: { feature: string; calls: number; units: number; krw: number }[];
};
export type CostDetail = {
  key: string;
  total: number;
  items: CostItem[];
  fixed: number;
  fixed_items: { name: string; krw: number }[];
  users: { id: string; name: string; krw: number; calls: number }[];
  user_count: number;
  per_person: number | null;
  courses: { id: string; name: string; krw: number; people: number }[];
  before_since: boolean;
  since: string | null;
};
export type CostSettings = {
  usd_krw: number;
  prices: Record<string, [number, number]>;
  stt_hour_usd: number;
  rf_credit_per_call: number;
  rf_free_credits: number;
  rf_credit_usd: number;
  fixed: { name: string; krw: number }[];
  budget_krw: number;
  spike_on: boolean;
  monthly_on: boolean;
};
export type CostActual = {
  month: string;
  configured: boolean;
  error?: "key" | "failed" | null;
  usd?: number;
  krw?: number;
  counted_krw?: number;
  before_since?: boolean;
  partial?: boolean;
};
export const getCosts = (tab: "day" | "month" | "year", month = "", year = "") =>
  request<CostOverview>(`/manage/costs?tab=${tab}&month=${month}&year=${year}`, {}, 60000);
export const getCostDetail = (key: string) => request<CostDetail>(`/manage/costs/detail?key=${key}`, {}, 60000);
export const getCostSettings = () => request<CostSettings & { admin_key: boolean }>("/manage/costs/settings");
export const saveCostSettings = (v: CostSettings) => request<CostSettings & { admin_key: boolean }>("/manage/costs/settings", jsonInit("PUT", v));
export const getCostXlsx = (year: string) => request<{ path: string; name: string }>(`/manage/costs/links?year=${year}`, { method: "POST" }, 60000);
/** 지난달 요약 알림을 지금 내 휴대폰으로 받아 보기 (sent = 알림이 간 휴대폰 수) */
export const sendCostMonthlyTest = (lang: string) =>
  request<{ sent: number; month: string; text: string }>(`/manage/costs/monthly-test?lang=${lang}`, { method: "POST" }, 60000);
export const getCostActual = (month: string) => request<CostActual>(`/manage/costs/actual?month=${month}`, {}, 60000);

// ---- 수업 듣기 웰디 2번: 수업 요약과 보내기 ----

export type LessonSummary = {
  id: string;
  lesson_id: string | null;
  course_id: string;
  course_name: string;
  lesson_at: string;
  title: string;
  points: string[];
  qa: { q: string; a: string }[];
  terms: { term: string; meaning: string }[];
  status: "draft" | "sent";
  sent_at: string | null;
  lang: string;
  translated: boolean;
};
export type LessonSummaryRow = Pick<LessonSummary, "id" | "lesson_id" | "course_name" | "lesson_at" | "title" | "status" | "sent_at">;
export type LessonSummaryEdit = Pick<LessonSummary, "title" | "points" | "qa" | "terms">;

export const getLessonSummaryOf = (lessonId: string) =>
  request<{ summary: LessonSummary | null; on: boolean }>(`/lessons/${lessonId}/summary`);
/** 요약 만들기: AI 가 받아쓴 글을 읽고 만든다 (20초쯤) */
export const makeLessonSummary = (lessonId: string) =>
  request<LessonSummary>(`/lessons/${lessonId}/summary`, { method: "POST" }, 150000);
export const saveLessonSummary = (id: string, v: LessonSummaryEdit) =>
  request<LessonSummary>(`/lesson-summaries/${id}`, jsonInit("PUT", v));
export const sendLessonSummary = (id: string) => request<LessonSummary>(`/lesson-summaries/${id}/send`, { method: "POST" });
export const deleteLessonSummary = (id: string) => request<{ ok: boolean }>(`/lesson-summaries/${id}`, { method: "DELETE" });
export const getLessonSummaries = () => request<{ summaries: LessonSummaryRow[] }>("/lesson-summaries");
/** 내 언어로 (처음 여는 언어는 번역하느라 10초쯤 걸릴 수 있다) */
export const getLessonSummary = (id: string, lang: string) =>
  request<LessonSummary>(`/lesson-summaries/${id}?lang=${lang}`, {}, 120000);
/** 교사용 수업 정리본 (박사 2026-12-22): 받아쓴 글 전체를 주제별로. 교사·관리자만, 교육생에게는 안 보냄 */
export type LessonFull = {
  id: string;
  lesson_id: string | null;
  course_id: string;
  course_name: string;
  teacher_name: string;
  lesson_at: string;
  ended_at: string | null;
  seconds: number;
  title: string;
  topics: { title: string; points: string[] }[];
  demo: string[];
  qa: { q: string; a: string }[];
  terms: { term: string; meaning: string }[];
  homework: string;
  made_at: string | null;
  updated_at: string | null;
};
export type LessonFullEdit = Pick<LessonFull, "title" | "topics" | "demo" | "qa" | "terms" | "homework">;
export type LessonFullRow = Pick<LessonFull, "id" | "lesson_id" | "course_name" | "lesson_at" | "title">;
export const getLessonFullOf = (lessonId: string) => request<{ full: LessonFull | null; on: boolean; lines: number }>(`/lessons/${lessonId}/full`);
/** 정리본 만들기: 긴 수업은 10분씩 나눠 정리하느라 1~3분 걸린다 */
export const makeLessonFull = (lessonId: string) => request<{ full: LessonFull }>(`/lessons/${lessonId}/full`, { method: "POST" }, 300000);
export const getLessonFulls = () => request<{ fulls: LessonFullRow[] }>("/lesson-fulls");
export const getLessonFull = (id: string) => request<{ full: LessonFull }>(`/lesson-fulls/${id}`);
export const saveLessonFull = (id: string, v: LessonFullEdit) => request<{ full: LessonFull }>(`/lesson-fulls/${id}`, jsonInit("PUT", v));
export const deleteLessonFull = (id: string) => request<{ ok: boolean }>(`/lesson-fulls/${id}`, { method: "DELETE" });
export const getLessonFullPdfLink = (id: string) => request<{ path: string; expires_at: number }>(`/lesson-fulls/${id}/links`, { method: "POST" });
/** 수업 중 음성 명령: 최근 수업 내용으로 돌발 OX 를 만들어 반에 보낸다 (10~20초) */
export const sendLessonOx = (id: string, count = 1) =>
  request<{ question: string; answer: number; count: number }>(`/lessons/${id}/ox`, jsonInit("POST", { count }), 90000);

// ---- 수업 요약 복습 문제 (박사 승인 2026-12-05) ----

/** 교사가 보는 문제 (정답 포함). choices = 객관식 보기 4개 / 단답형 다른 정답 / 서술형 채점 핵심 내용 */
export type LessonQuizQ = {
  id: string;
  seq: number;
  kind: QuizKind;
  question: string;
  choices: string[];
  answer: number | null;
  model_answer: string;
  explanation: string;
  /** 교육생이 "이 부분 모르겠어요"로 표시한 곳에서 낸 문제 */
  from_mark: boolean;
  report_count: number;
};
export type LessonQuizEdit = Pick<LessonQuizQ, "question" | "choices" | "answer" | "model_answer" | "explanation">;
export type LessonQuizInfo = { on: boolean; sent: boolean; making: boolean; questions: LessonQuizQ[]; counts: KindCounts; max: KindCounts; total_max: number };
export const getLessonQuiz = (sid: string) => request<LessonQuizInfo>(`/lesson-summaries/${sid}/quiz`);
/** 종류별 개수를 정해 다시 만들기 (10~30초) */
export const makeLessonQuiz = (sid: string, counts: KindCounts) =>
  request<{ questions: LessonQuizQ[]; counts: KindCounts }>(`/lesson-summaries/${sid}/quiz`, jsonInit("POST", counts), 150000);
export const moreLessonQuiz = (sid: string, kind: QuizKind) =>
  request<{ question: LessonQuizQ }>(`/lesson-summaries/${sid}/quiz/more`, jsonInit("POST", { kind }), 150000);
export const saveLessonQuizQ = (qid: string, v: LessonQuizEdit) => request<{ question: LessonQuizQ }>(`/lesson-quiz/${qid}`, jsonInit("PUT", v));
export const deleteLessonQuizQ = (qid: string) => request<{ ok: boolean }>(`/lesson-quiz/${qid}`, { method: "DELETE" });

/** 교사 결과: 문제는 많이 틀린 순서. rate = 맞은 비율(%), 채점된 답이 없으면 null */
export type LessonQuizResult = {
  sent: boolean;
  students: number;
  done: number;
  started: number;
  not_done: string[];
  questions: (LessonQuizQ & { answered: number; correct: number; rate: number | null; pending: { user_id: string; name: string; answer: string }[]; retry: number; retry_correct: number })[];
};
export const getLessonQuizResult = (sid: string) => request<LessonQuizResult>(`/lesson-summaries/${sid}/quiz/result`);
export const scoreLessonQuiz = (qid: string, uid: string, score: number) =>
  request<{ ok: boolean }>(`/lesson-quiz/${qid}/score/${uid}`, jsonInit("PUT", { score }));

/** 교육생이 보는 문제. 답한 뒤에만 answer·model_answer·explanation 이 온다 */
export type MyLessonQuizQ = {
  id: string;
  kind: QuizKind;
  question: string;
  choices: string[];
  translated: boolean;
  mine: { answer: string | null; correct: boolean | null; score: number | null; feedback: string; graded_by: string; reported: boolean; retried: boolean; retry_correct: boolean | null } | null;
  answer?: number | null;
  model_answer?: string;
  explanation?: string;
};
/** reward = 다 풀면 받는 '웰디의 조선소' 자원 (조선소를 시작한 교육생만). got = 방금 받은 양 */
export type LessonQuizReward = { reward: { steel?: number; tech?: number }; claimed: boolean; got: { steel?: number; tech?: number } | null } | null;
export type MyLessonQuiz = { summary_id: string; title: string; questions: MyLessonQuizQ[]; total: number; answered: number; correct: number; done: boolean; reward: LessonQuizReward };
/** 처음 여는 언어는 번역하느라 10초쯤 걸릴 수 있다 */
export const getMyLessonQuiz = (sid: string, lang: string) => request<MyLessonQuiz>(`/lesson-summaries/${sid}/quiz/mine?lang=${lang}`, {}, 90000);
export type LessonQuizAnswered = { question: MyLessonQuizQ; total: number; answered: number; correct: number; done: boolean; reward: LessonQuizReward };
export const answerLessonQuiz = (qid: string, answer: number | string, lang: string) =>
  request<LessonQuizAnswered>(`/lesson-quiz/${qid}/answer`, jsonInit("POST", { answer, lang }), 90000);
/** 전에 틀린 문제를 한 번 더 풀기 (처음 답은 그대로 남는다) */
export const retryLessonQuiz = (qid: string, answer: number | string, lang: string) =>
  request<{ question: MyLessonQuizQ; retry: { answer: string; correct: boolean | null; score: number | null; feedback: string } }>(
    `/lesson-quiz/${qid}/answer`, jsonInit("POST", { answer, lang, retry: true }), 90000);
export const reportLessonQuiz = (qid: string) => request<{ ok: boolean }>(`/lesson-quiz/${qid}/report`, { method: "POST" });
/** 어제까지 푼 복습 문제 가운데 틀리고 아직 다시 안 푼 문제 (3개까지) */
export const getLessonQuizRetry = (lang: string) => request<{ questions: MyLessonQuizQ[] }>(`/lesson-quiz/retry?lang=${lang}`, {}, 90000);

/** 교사 수업 듣기: 지난 수업의 OX 문제를 돌발 OX 로 다시 내기 */
export const getPastLessonOx = (lessonId: string) => request<{ count: number; title: string }>(`/lessons/${lessonId}/quiz-ox`);
export const sendPastLessonOx = (lessonId: string) =>
  request<{ count: number; title: string; question: string }>(`/lessons/${lessonId}/quiz-ox`, { method: "POST" }, 60000);

// ---- 교사용 "헷갈린 것 보고" ----
export type LessonReportNoteRef = { id: string; status: "draft" | "sent" } | null;
export type LessonReportTopic = {
  /** 저장된 주제 번호. -1 = 아직 주제로 묶지 않은 새 자료 */
  index: number;
  title: string;
  tip: string;
  students: number;
  marks: { ko: string; at_s: number; count: number; names: string[] }[];
  quiz: { id: string; kind: QuizKind; question: string; answered: number; correct: number; names: string[]; retry: number; retry_correct: number }[];
  ox: { question: string; answered: number; correct: number; names: string[] }[];
  /** 수업 뒤 이 주제를 웰디에게 물어본 교육생 수 (누구인지는 안 준다) */
  tutor: number;
  langs: { lang: string; n: number }[];
  /** 한 언어에 몰려 있으면 그 언어 */
  lang_hint: string | null;
  note: LessonReportNoteRef;
};
export type LessonReport = {
  on: boolean;
  lesson_id: string;
  course_id: string;
  course_name: string;
  lesson_at: string | null;
  title: string;
  made: boolean;
  made_at: string | null;
  /** 만든 뒤에 새 자료가 생겼다 */
  stale: boolean;
  /** 수업 기록이 지워져서 만든 때의 모습만 보여 준다 */
  kept: boolean;
  sources: { marks: number; mark_students: number; quiz_students: number; quiz_questions: number; ox: number; tutor: number; students: number; answers: number };
  evidence: number;
  thin: boolean;
  topics: LessonReportTopic[];
  help: { name: string; marks: number; wrong: number }[];
  help_min: number;
  has_summary: boolean;
  summary_sent: boolean;
};
export const getLessonReport = (lessonId: string) => request<LessonReport>(`/lessons/${lessonId}/report`, {}, 30000);
export const makeLessonReport = (lessonId: string) => request<LessonReport>(`/lessons/${lessonId}/report`, { method: "POST" }, 120000);
export const sendReportOx = (lessonId: string, index: number) =>
  request<{ count: number; question: string; made: boolean }>(`/lessons/${lessonId}/report/topics/${index}/ox`, { method: "POST" }, 90000);
export type LessonNote = {
  id: string;
  lesson_id: string | null;
  course_name: string;
  title: string;
  lesson_title: string;
  body: string;
  status: "draft" | "sent";
  sent_at: string | null;
  created_at: string | null;
  translated: boolean;
};
export const makeReportNote = (lessonId: string, index: number) =>
  request<{ note: LessonNote }>(`/lessons/${lessonId}/report/topics/${index}/note`, { method: "POST" }, 90000);
export const getLessonNote = (id: string, lang: string) => request<{ note: LessonNote }>(`/lesson-notes/${id}?lang=${lang}`, {}, 90000);
export const saveLessonNote = (id: string, v: { title: string; body: string }) => request<{ note: LessonNote }>(`/lesson-notes/${id}`, jsonInit("PUT", v));
export const sendLessonNote = (id: string) => request<{ note: LessonNote }>(`/lesson-notes/${id}/send`, { method: "POST" });
export const deleteLessonNote = (id: string) => request<{ ok: boolean }>(`/lesson-notes/${id}`, { method: "DELETE" });
export type LessonNoteRow = { id: string; title: string; lesson_title: string; sent_at: string | null };
export const getLessonNotes = (lang: string) => request<{ notes: LessonNoteRow[] }>(`/lesson-notes?lang=${lang}`);
export type LessonReportCard = { lesson_id: string; lesson_at: string | null; made: boolean; topics: string[] } | null;
export const getLessonReportCard = (courseId: string) => request<{ card: LessonReportCard }>(`/lesson-reports/card?course_id=${courseId}`);
export type LessonWeekReport = {
  on: boolean;
  course_id: string;
  days: number;
  /** 최근 며칠 안에 보고가 있는 수업 수 */
  lessons: number;
  made: boolean;
  made_at: string | null;
  stale: boolean;
  themes: { title: string; tip: string; lessons: number; students: number; items: { lesson_id: string; lesson_title: string; lesson_at: string | null; topic: string; students: number }[] }[];
};
export const getLessonWeekReport = (courseId: string) => request<LessonWeekReport>(`/lesson-reports/week?course_id=${courseId}`);
export const makeLessonWeekReport = (courseId: string) => request<LessonWeekReport>("/lesson-reports/week", jsonInit("POST", { course_id: courseId }), 120000);

// ---- 홈 맨 위 "확인할 일" ----
export type InboxKind =
  | "lesson_summary" | "lesson_note" | "quiz_scored" | "quiz_pending" | "quiz_report" | "signup" | "tutor_report" | "practice_photo" | "ox_result" | "late_mark" | "backup_failed" | "purge_soon" | "photo_done" | "absent_streak"
  | "cert_help" | "cert_result"
  | "safety_open_miss" | "safety_close_miss" | "safety_ppe_missing" | "safety_report"
  | "notice"
  | "feedback_new" | "feedback_update"
  | "ai_optout";
export type InboxOxQ = { question: string; answer: number; explanation?: string; tr?: Record<string, { question?: string | null; explanation?: string | null }> };
export type InboxItem = {
  id: string; kind: InboxKind; ref_id: string; name: string; created_at: string | null;
  data: { quiz?: number; role?: string; n?: number; answered?: number; correct?: number; mine?: (number | null)[]; qs?: InboxOxQ[]; at?: string; delete_on?: string; exam_id?: string; test_no?: string; days?: number; result?: string; by?: string; items?: string[]; course_id?: string; kind?: string; important?: boolean; tr?: Record<string, string>; no?: number; status?: string };
};
export const getInbox = () => request<{ count: number; items: InboxItem[] }>("/inbox", {}, 20000);
export const seenInbox = (id: string) => request<{ ok: boolean }>(`/inbox/${id}/seen`, { method: "POST" });
export const seenInboxSome = (ids: string[]) => request<{ ok: boolean }>("/inbox/seen", json("POST", { ids }));
export const seenInboxAll = () => request<{ ok: boolean }>("/inbox/seen-all", { method: "POST" });

// ---- 웰디 사용법 안내 (박사 승인 2026-12-05): 본 안내 기억 ----
export type GuideState = { ok: boolean; seen: Record<string, number>; off: boolean; global_on?: boolean; reset_at?: string | null };
/** 관리자: 모든 사람 안내 저절로 띄우기 켜기/끄기, 본 표시 지우기 */
export type GuideGlobal = { on: boolean; reset_at: string | null };
export const getGuideGlobal = () => request<GuideGlobal>("/manage/guide");
export const setGuideGlobal = (on: boolean) => request<GuideGlobal>("/manage/guide", json("PUT", { on }));
export const resetAllGuides = () => request<GuideGlobal>("/manage/guide/reset", json("POST", {}));
export const getGuideState = () => request<GuideState>("/guide", {}, 20000);
export const markGuideSeen = (id: string, ver: number, done = false) =>
  request<{ ok: boolean; reward?: Record<string, number> | null }>("/guide/seen", json("POST", { id, ver, done }));
export const resetGuides = (ids: string[] = []) => request<{ ok: boolean }>("/guide/reset", json("POST", { ids }));
export const setGuidesOff = (off: boolean) => request<{ ok: boolean }>("/guide/off", json("POST", { off }));

// ---- 출석 체크 (새 기능 4번, 박사 승인 2026-12-06) ----
export type AttendStatus = "present" | "late" | "absent" | "early" | "excused";
export const ATTEND_STATUSES: AttendStatus[] = ["present", "late", "absent", "early", "excused"];
export type AttendCounts = Record<AttendStatus, number> & { none?: number };
/** 교사 홈 "오늘 우리 반"의 출석 요약 */
export type AttendToday = {
  on: boolean; need_sql?: boolean; open?: string | null; latest?: string | null; sessions?: number; counts?: AttendCounts | null;
};
export type AttendSession = {
  id: string; course_id: string; day: string; started_at: string; late_at: string; closes_at: string; open: boolean; code?: string; left?: number;
};
export type AttendRosterRow = {
  id: string; name: string; avatar_url?: string | null; avatar_key?: string | null;
  status: AttendStatus | null; checked_at: string | null; method: string | null; note: string; edited: boolean;
};
export type AttendSessionView = AttendSession & { course: string; students: AttendRosterRow[]; counts: AttendCounts; can_edit: boolean };
export type AttendRecord = { day: string; started_at: string; status: AttendStatus; checked_at: string | null; note: string };
export type AttendMe = {
  on: boolean; need_sql?: boolean;
  open?: { session_id: string; closes_at: string; late_at: string; mine: AttendStatus | null } | null;
  today?: AttendRecord[]; month?: string; records?: AttendRecord[]; counts?: Partial<AttendCounts>; rate?: number | null;
  reward?: { on: boolean; steel: number; week_steel: number; week_days: number };
};
export type AttendCheck = { ok: boolean; already: boolean; status: AttendStatus; checked_at: string | null; reward: { steel: number; week_steel: number } | null };
export type AttendReport = {
  course: { id: string; name: string }; month: string; days: string[];
  sessions: { id: string; day: string; started_at: string; open: boolean }[];
  rows: { id: string; name: string; cells: (AttendStatus | null)[][]; counts: AttendCounts; rate: number | null; notes: string[] }[];
  title: string; can_edit: boolean;
};
export type AttendSettings = {
  on: boolean; late_min: number; close_min: number; one_device: boolean; reward_on: boolean; reward_steel: number; week_steel: number; week_days: number;
};
export const startAttend = (cid: string, force = false) =>
  request<AttendSession>(`/attendance/courses/${cid}/start${force ? "?force=1" : ""}`, { method: "POST" });
export const closeAttend = (sid: string) => request<AttendSession>(`/attendance/sessions/${sid}/close`, { method: "POST" });
export const getAttendSession = (sid: string) => request<AttendSessionView>(`/attendance/sessions/${sid}`, {}, 20000);
export const editAttendMark = (sid: string, uid: string, status: AttendStatus, note = "") =>
  request<{ ok: boolean }>(`/attendance/sessions/${sid}/marks/${uid}`, json("PUT", { status, note }));
export const getAttendMe = (month = "") => request<AttendMe>(`/attendance/me${month ? `?month=${month}` : ""}`, {}, 20000);
export const checkAttend = (code: string, method: "code" | "voice" = "code") => request<AttendCheck>("/attendance/check", json("POST", { code, method }));
export const getAttendReport = (cid: string, month: string) => request<AttendReport>(`/attendance/courses/${cid}/report?month=${month}`, {}, BOARD_TIMEOUT);
export const getAttendReportLinks = (cid: string, month: string) =>
  request<{ links: ReportLink[]; expires_at: number }>(`/attendance/courses/${cid}/report-links?month=${month}`, { method: "POST" });
export const getAttendSettings = () => request<AttendSettings>("/attendance/settings");
export const saveAttendSettings = (v: AttendSettings) => request<AttendSettings>("/attendance/settings", json("PUT", v));
/** 출석 오류 코드 → 번역 열쇠 */
export function attendErrorKey(e: unknown): { key: string; seconds?: number } {
  if (e instanceof NetworkError && e.detail?.code && String(e.detail.code).startsWith("attend_")) {
    return { key: `at_err_${String(e.detail.code).slice(7)}`, seconds: Number((e.detail as { seconds?: number }).seconds) || 0 };
  }
  return { key: "error_network" };
}

// ---- 선급 시험 준비 (새 기능 5번, 박사 승인 2026-12-06) ----
export type CertLevel = "help" | "few" | "soon" | "ready" | "no_rules";
export type CertStage = "visual" | "ut" | "bend" | "macro";
export const CERT_STAGES: CertStage[] = ["visual", "ut", "bend", "macro"];
export const CERT_DEFECTS = ["crack", "porosity", "undercut", "overlap", "slag", "fusion", "penetration", "other"] as const;
export type CertDefect = (typeof CERT_DEFECTS)[number];
export type CertResult = "pass" | "fail" | "absent";
export type CertTest = {
  id: string; test_no: string; code: string; product: "plate" | "pipe"; joint: "butt" | "fillet"; auto: boolean;
  material: string; process: string; processes: string[]; positions: string[]; filler: string; diameter: string; thickness: string;
  q_joint: string; q_filler: string; q_positions: string; q_diameter: string; q_thickness: string;
  std_minutes: number | null; active?: boolean; sort?: number; next_test?: CertStage; exists?: boolean;
};
export type CertPosReady = { position: string; n: number; pass: number; review: number; fail: number; level: CertLevel; defects: [string, number][] };
export type CertReadiness = { level: CertLevel; positions: CertPosReady[] };
export type CertMock = { position: string; submission_id: string | null; verdict: "pass" | "review" | "fail" | null; minutes: number | null; over: number; teacher: "pass" | "fail" | null };
export type CertPosResult = { result: "pass" | "fail" | null; stage: CertStage | null; defects: CertDefect[] };
export type CertExamBrief = {
  id: string; course_id: string; exam_at: string; place: string; std_minutes: number; note: string; retry_of: string | null; days_left: number;
  mock: { started_at: string | null; ended_at: string | null }; test: CertTest | null;
  takers: number; pass: number; fail: number; absent: number; done: boolean;
};
export type CertRules = { recent: number; ready_pct: number; soon_pct: number; min_photos: number };
export type CertTaker = {
  id: string; name: string; avatar_url?: string | null; avatar_key?: string | null;
  readiness: CertReadiness | null; mock: CertMock[] | null; result: CertResult | null; positions: Record<string, CertPosResult>;
  note: string; entered_at: string | null;
};
export type CertExamView = CertExamBrief & {
  course: { id: string; name: string }; students: CertTaker[]; levels: Record<CertLevel, number>; rules_on: boolean; can_edit: boolean; settings: CertRules;
};
export type CertMyExam = CertExamBrief & {
  result: CertResult | null; positions: Record<string, CertPosResult>; note: string; readiness: CertReadiness | null; mock: CertMock[] | null;
};
export type CertMe = {
  on: boolean; need_sql?: boolean; exams?: CertMyExam[]; quals?: { exam_id: string; test: CertTest; passed_on: string }[];
  rules_on?: boolean; settings?: CertRules;
};
export type CertCourse = { course: { id: string; name: string }; need_sql?: boolean; exams: CertExamBrief[]; can_edit: boolean };
export type CertSummary = { on: boolean; need_sql?: boolean; next?: (CertExamBrief & { levels: Record<CertLevel, number> }) | null; more?: number };
export type CertSettings = {
  on: boolean; recent: number; ready_pct: number; soon_pct: number; min_photos: number; std_minutes: number;
  notify: boolean; help_days: number; reward_on: boolean; reward_steel: number;
};
export type CertExamInput = { test_id: string; exam_at: string; place: string; std_minutes: number | null; note: string; takers: string[]; retry_of?: string | null };

export const getCertMe = () => request<CertMe>("/cert/me", {}, BOARD_TIMEOUT);
export const listCertTests = (all = false) => request<{ items: CertTest[]; need_sql?: boolean }>(`/cert/tests${all ? "?all=true" : ""}`);
export const saveCertTest = (v: Partial<CertTest> & { test_no: string; position?: string }) => request<CertTest>("/cert/tests", json("POST", v));
export const saveCertTests = (rows: CertTest[]) => request<{ ok: boolean; saved: number; new: number }>("/cert/tests/bulk", json("POST", { rows }), BOARD_TIMEOUT);
export const deleteCertTest = (id: string) => request<{ ok: boolean; deleted: boolean }>(`/cert/tests/${id}`, { method: "DELETE" });
export const getCertCourse = (cid: string) => request<CertCourse>(`/cert/courses/${cid}`, {}, BOARD_TIMEOUT);
export const getCertSummary = (cid: string) => request<CertSummary>(`/cert/courses/${cid}/summary`, {}, BOARD_TIMEOUT);
export const createCertExam = (cid: string, v: CertExamInput) => request<{ id: string }>(`/cert/courses/${cid}/exams`, json("POST", v));
export const editCertExam = (eid: string, v: CertExamInput) => request<{ ok: boolean }>(`/cert/exams/${eid}`, json("PUT", v));
export const deleteCertExam = (eid: string) => request<{ ok: boolean }>(`/cert/exams/${eid}`, { method: "DELETE" });
export const getCertExam = (eid: string) => request<CertExamView>(`/cert/exams/${eid}`, {}, BOARD_TIMEOUT);
export const certMock = (eid: string, action: "start" | "stop" | "reset") => request<{ ok: boolean }>(`/cert/exams/${eid}/mock`, json("POST", { action }));
export const markCertMock = (eid: string, uid: string, position: string, teacher: "pass" | "fail" | null) =>
  request<{ ok: boolean }>(`/cert/exams/${eid}/takers/${uid}/mock`, json("PUT", { position, teacher }));
export const putCertResult = (eid: string, uid: string, v: { absent: boolean; positions: Record<string, CertPosResult>; note: string }) =>
  request<{ ok: boolean; result: CertResult | null }>(`/cert/exams/${eid}/takers/${uid}/result`, json("PUT", v));
export const passRestCert = (eid: string) => request<{ ok: boolean; n: number }>(`/cert/exams/${eid}/pass-rest`, { method: "POST" });
export const getCertReportLinks = (cid: string) => request<{ links: ReportLink[]; expires_at: number }>(`/cert/courses/${cid}/report-links`, { method: "POST" });
export const getCertSettings = () => request<CertSettings>("/cert/settings");
export const saveCertSettings = (v: CertSettings) => request<CertSettings>("/cert/settings", json("PUT", v));
/** 시험 종류 표 사진(여러 장) → AI 가 읽은 줄 (저장 안 함, 1~3분) */
export async function extractCertTests(files: PickedFile[]): Promise<{ rows: CertTest[]; failed_files: number }> {
  const form = new FormData();
  for (const f of files) {
    const type = f.mimeType || (/\.pdf$/i.test(f.name) ? "application/pdf" : "image/jpeg");
    if (Platform.OS === "web") {
      const blob = f.file ?? (await (await fetch(f.uri)).blob());
      form.append("files", blob, f.name);
    } else {
      form.append("files", { uri: f.uri, name: f.name, type } as unknown as Blob);
    }
  }
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_URL}/cert/tests/extract`);
    if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.timeout = 300000;
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText));
        } catch {
          reject(new NetworkError("cert: bad response"));
        }
        return;
      }
      if (xhr.status === 401) onUnauthorized?.();
      let detail: { code?: string } | null = null;
      try {
        const d = JSON.parse(xhr.responseText)?.detail;
        if (d && typeof d === "object") detail = d;
      } catch {
        /* 본문이 JSON 이 아님 */
      }
      reject(new NetworkError(`cert: server ${xhr.status}`, xhr.status, detail));
    };
    xhr.onerror = () => reject(new NetworkError("cert: network"));
    xhr.ontimeout = () => reject(new NetworkError("cert: timeout"));
    xhr.send(form);
  });
}
/** 선급 시험 오류 코드 → 번역 열쇠 */
export function certErrorKey(e: unknown): string {
  const code = e instanceof NetworkError ? String(e.detail?.code ?? "") : "";
  if (code.startsWith("cert_")) return `ce_err_${code.slice(5)}`;
  if (["ai_busy", "ai_failed", "ai_key_invalid", "ai_not_configured", "too_large", "bad_file"].includes(code)) return `auth_err_${code}`;
  return "error_network";
}

// ---- 수료 포트폴리오 (새 기능 6번, server/portfolio.py) ----

export type PfShot = { id: string; score: number; day: string; work_type: "plate" | "pipe"; process: string; position: string; url?: string | null };
export type PfNote = { text: string; en: string; confirmed_at: string | null; status: "none" | "draft" | "confirmed" };
export type PfData = {
  course: { id: string; name: string };
  student: { id: string; name: string; avatar_url?: string | null };
  period: { from: string | null; to: string | null };
  org: string;
  skills: { work_type: "plate" | "pipe"; process: string; position: string; n: number; best: number; judged: number; pass_rate: number | null }[];
  quals: { test_no: string; code: string; passed_on: string; q_positions: string; q_thickness: string; q_diameter: string }[];
  picks: PfShot[];
  picked_by_hand: boolean;
  candidates: PfShot[];
  photos: { n: number; avg: number | null; best: number | null; first_avg: number | null; last_avg: number | null; trend: { week: string; n: number; avg: number | null }[] };
  theory: { title: string; date: string; score: number | null }[];
  practice: { title: string; date: string; score: number; kind: string }[];
  attendance: { rate: number | null; days: number; counts: Record<string, number> } | null;
  note: PfNote;
  verify: { enabled: boolean; off: boolean; issued_at: string | null; path: string | null };
};
export type PfMe = { on: boolean; self_make?: boolean; need_sql?: boolean; courses?: { id: string; name: string }[]; course_id?: string; data?: PfData };
export type PfView = { data: PfData; can_edit_note: boolean; can_pick: boolean; draft: string };
export type PfList = { course: { id: string; name: string }; can_edit: boolean; students: { id: string; name: string; note: PfNote["status"]; issued: boolean }[] };
export type PfSettings = { on: boolean; self_make: boolean; verify_on: boolean; org_name: string };

export const getPfMe = (course = "") => request<PfMe>(`/portfolio/me${course ? `?course=${course}` : ""}`, {}, BOARD_TIMEOUT);
export const getPfList = (cid: string) => request<PfList>(`/portfolio/courses/${cid}`, {}, BOARD_TIMEOUT);
export const getPfStudent = (cid: string, uid: string) => request<PfView>(`/portfolio/courses/${cid}/students/${uid}`, {}, BOARD_TIMEOUT);
export const savePfPicks = (cid: string, uid: string, picks: string[]) =>
  request<{ picks: string[] }>(`/portfolio/courses/${cid}/students/${uid}/picks`, json("PUT", { picks }));
export const savePfVerify = (cid: string, uid: string, off: boolean) =>
  request<{ off: boolean }>(`/portfolio/courses/${cid}/students/${uid}/verify`, json("PUT", { off }));
export const savePfNote = (cid: string, uid: string, v: { note: string; note_en: string; confirm?: boolean | null }) =>
  request<PfNote>(`/portfolio/courses/${cid}/students/${uid}/note`, json("PUT", v), BOARD_TIMEOUT);
/** PDF(uid 있음) 또는 반 전체 ZIP(교사·행정) 10분 링크 */
export const getPfLink = (cid: string, v: { uid?: string; lang: "ko" | "en" }) =>
  request<{ fmt: "pdf" | "zip"; path: string; expires_at: number }>(`/portfolio/courses/${cid}/links`, json("POST", v), BOARD_TIMEOUT);
export const getPfSettings = () => request<PfSettings>("/portfolio/settings");
export const savePfSettings = (v: PfSettings) => request<PfSettings>("/portfolio/settings", json("PUT", v));
/** 포트폴리오 오류 코드 → 번역 열쇠 */
export function pfErrorKey(e: unknown): string {
  const code = e instanceof NetworkError ? String(e.detail?.code ?? "") : "";
  if (code.startsWith("portfolio_")) return `pf_err_${code.slice(10)}`;
  if (code === "forbidden") return "pf_err_forbidden";
  return "error_network";
}

// ---- 안전 점검 체크 (새 기능 7번, server/safety.py) ----
export type SafetyKind = "windows" | "open" | "close";
export type SafetyItem = { key: string; label?: Record<string, string> };
export type SafetyFacilityRec = { id: string; at: string; by_name: string; items: string[]; argon: boolean; photos: number } | null;
export type SafetyRoom = { windows: SafetyFacilityRec; open: SafetyFacilityRec; close: SafetyFacilityRec; used: boolean; closed: boolean; argon: boolean };
export type SafetyToday = {
  on: boolean; need_sql?: boolean; windows?: boolean; closed?: boolean; used?: boolean; done?: number; total?: number;
  duty?: string[]; duty_set?: boolean; reports?: number;
};
export type SafetyMe = {
  on: boolean; student?: boolean; need_sql?: boolean; course?: string | null; day?: string;
  rooms?: Record<string, SafetyRoom>; room_names?: string[]; open_by?: string; close_by?: string;
  duty?: { names: string[]; me: boolean; next_names: string[]; next_me: boolean; my_week: string | null; my_no: number | null; handover_done: boolean; friday: boolean };
  ppe?: { items: SafetyItem[]; done: boolean; at: string | null; missing: string[]; ai: { seen: Record<string, boolean | null> } | null };
  photo_ai?: boolean; block_upload?: boolean;
  quiz?: { n: number; answered: boolean | null; answer: boolean | null } | null;
  reward?: { steel: number; week_steel: number; week_days: number };
  report_kinds?: string[];
};
export type SafetyPerson = {
  id: string; name: string; no: number | null; state: "done" | "missing" | "none"; missing: string[]; at: string | null; by: string | null; ai_missing: string[];
};
export type SafetyReportRow = {
  id: string; kind: string; room: string; text: string; text_ko: string; photo_url: string | null; status: "open" | "seen" | "fixed"; created_at: string; name: string;
};
export type SafetyCourse = {
  course: { id: string; name: string }; day: string; rooms: Record<string, SafetyRoom>; open_by: string; close_by: string;
  roster_count: number; duty_set: boolean;
  duty: { names: string[]; nos: number[]; linked: boolean[]; next_names: string[]; next_nos: number[]; handover: { at: string } | null; friday: boolean };
  people: SafetyPerson[]; counts: { done: number; missing: number; none: number }; reports: SafetyReportRow[]; ppe_items: SafetyItem[]; can_edit: boolean;
};
export type SafetyRosterRow = { id: string; no: number; name: string; user_id: string | null; status: "active" | "left" };
export type SafetyRoster = {
  course: { id: string; name: string }; rows: SafetyRosterRow[]; students: { id: string; name: string }[];
  duty: { anchor_week: string; anchor_no: number } | null; weeks: { week: string; nos: number[]; names: string[] }[]; can_edit: boolean;
};
export type SafetyDraftRow = { no: number; name: string; user_id?: string | null };
export type SafetySettings = {
  on: boolean; rooms: string[]; open_by: string; close_by: string; ppe_off: string[]; ppe_extra: { key: string; label: Record<string, string> }[];
  photo_ai: boolean; block_upload: boolean; quiz_on: boolean; reward_steel: number; week_steel: number; week_days: number;
};
export type SafetyReportBook = {
  course: { id: string; name: string }; month: string; days: string[];
  facility: { day: string; room: string; windows: string; open: string; close: string }[];
  people: { name: string; no: number | null; cells: ("done" | "missing" | null)[]; done: number }[];
  reports: SafetyReportRow[]; title: string;
};

export const getSafetyMe = () => request<SafetyMe>("/safety/me", {}, 20000);
export const saveSafetyPpe = (ok: string[], missing: string[], room = "") =>
  request<{ ok: boolean; done: boolean; missing: string[]; reward: { week_steel: number } | null }>("/safety/ppe", json("POST", { ok, missing, room }));
export const answerSafetyQuiz = (answer: boolean) =>
  request<{ ok: boolean; already: boolean; right: boolean; answer: boolean; reward: { steel: number } | null }>("/safety/quiz", json("POST", { answer }));
export const safetyHandover = (course_id: string) => request<{ ok: boolean }>("/safety/handover", json("POST", { course_id }));
export const getSafetyCourse = (cid: string) => request<SafetyCourse>(`/safety/courses/${cid}/today`, {}, BOARD_TIMEOUT);
export const markSafetyPpe = (cid: string, uid: string, done: boolean) => request<{ ok: boolean }>(`/safety/courses/${cid}/ppe/${uid}`, json("PUT", { done }));
export const remindSafety = (cid: string) => request<{ ok: boolean; n: number }>(`/safety/courses/${cid}/remind`, { method: "POST" });
export const setSafetyReport = (rid: string, status: "seen" | "fixed") => request<{ ok: boolean }>(`/safety/reports/${rid}`, json("PUT", { status }));
export const getSafetyRoster = (cid: string) => request<SafetyRoster>(`/safety/courses/${cid}/roster`, {}, BOARD_TIMEOUT);
export const saveSafetyRoster = (cid: string, rows: SafetyDraftRow[], first_no: number | null, replace = true) =>
  request<SafetyRoster>(`/safety/courses/${cid}/roster`, json("PUT", { rows, first_no, replace }), BOARD_TIMEOUT);
export const editSafetyRow = (rid: string, v: { no?: number; name?: string; user_id?: string; status?: "active" | "left" }) =>
  request<{ ok: boolean }>(`/safety/roster/${rid}`, json("PATCH", v));
export const deleteSafetyRow = (rid: string) => request<{ ok: boolean }>(`/safety/roster/${rid}`, { method: "DELETE" });
export const setSafetyDuty = (cid: string, no: number) => request<SafetyRoster>(`/safety/courses/${cid}/duty`, json("PUT", { no }));
export const getSafetyFacilityPhotos = (fid: string) => request<{ urls: string[] }>(`/safety/facility/${fid}/photos`);
export const getSafetyReport = (cid: string, month: string) => request<SafetyReportBook>(`/safety/courses/${cid}/report?month=${month}`, {}, BOARD_TIMEOUT);
export const getSafetyReportLinks = (cid: string, month: string) =>
  request<{ links: ReportLink[]; expires_at: number }>(`/safety/courses/${cid}/report-links?month=${month}`, { method: "POST" });
export const getSafetySettings = () => request<SafetySettings>("/safety/settings");
export const saveSafetySettings = (v: SafetySettings) => request<SafetySettings>("/safety/settings", json("PUT", v), 60000);

/** 사진·파일을 FormData 로 보낸다 (SDK 58 의 fetch 는 { uri } 파일을 못 담아서 XMLHttpRequest) */
async function sendForm<T>(path: string, fields: Record<string, string>, files: { field: string; f: PickedFile }[], timeoutMs = 120000): Promise<T> {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  for (const { field, f } of files) {
    const type = f.mimeType || (/\.pdf$/i.test(f.name) ? "application/pdf" : /\.xlsx$/i.test(f.name) ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : /\.csv$/i.test(f.name) ? "text/csv" : "image/jpeg");
    if (Platform.OS === "web") {
      const blob = f.file ?? (await (await fetch(f.uri)).blob());
      form.append(field, blob, f.name);
    } else {
      form.append(field, { uri: f.uri, name: f.name, type } as unknown as Blob);
    }
  }
  const step = path.split("/")[1] || "api";
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_URL}${path}`);
    for (const [k, v] of Object.entries(authHeaders())) xhr.setRequestHeader(k, v);
    xhr.timeout = timeoutMs;
    xhr.onload = () => {
      setOnline(true);
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText));
        } catch {
          reject(new NetworkError(`${step}: bad response`));
        }
        return;
      }
      if (xhr.status === 401) onUnauthorized?.();
      let detail: { code?: string } | null = null;
      try {
        const d = JSON.parse(xhr.responseText)?.detail;
        if (d && typeof d === "object") detail = d;
      } catch {
        /* 본문이 JSON 이 아님 */
      }
      reject(new NetworkError(`${step}: server ${xhr.status}`, xhr.status, detail));
    };
    xhr.onerror = () => {
      setOnline(false);
      reject(new NetworkError(`${step}: network`));
    };
    xhr.ontimeout = () => reject(new NetworkError(`${step}: timeout`));
    xhr.send(form);
  });
}

export const sendSafetyFacility = (v: { course_id: string; room: string; kind: SafetyKind; items: string[]; argon: boolean }, photos: PickedFile[]) =>
  sendForm<{ ok: boolean; id: string; rooms: Record<string, SafetyRoom> }>(
    "/safety/facility",
    { course_id: v.course_id, room: v.room, kind: v.kind, items: JSON.stringify(v.items), argon: v.argon ? "1" : "" },
    photos.map((f) => ({ field: "photos", f })),
  );
export const checkSafetyPhoto = (f: PickedFile) =>
  sendForm<{ seen: Record<string, boolean | null>; missing: string[] }>("/safety/ppe/photo", {}, [{ field: "photo", f }], 90000);
export const sendSafetyReport = (v: { kind: string; text: string; room: string; lang: string }, photo: PickedFile | null) =>
  sendForm<{ ok: boolean; id: string }>("/safety/reports", v, photo ? [{ field: "photo", f: photo }] : []);
export const readSafetyRoster = (cid: string, f: PickedFile) =>
  sendForm<{ rows: SafetyDraftRow[] }>(`/safety/courses/${cid}/roster/read`, {}, [{ field: "file", f }], 180000);

/** 안전 점검 오류 코드 → 번역 열쇠 */
export function safetyErrorKey(e: unknown): string {
  const code = e instanceof NetworkError ? String(e.detail?.code ?? "") : "";
  if (code.startsWith("safety_")) return `sf_err_${code.slice(7)}`;
  if (["ai_busy", "ai_failed", "ai_key_invalid", "ai_not_configured", "too_large", "bad_file"].includes(code)) return `auth_err_${code}`;
  return "error_network";
}

// ---- 공지·일정 게시판 (새 기능 8번, 박사 승인 2026-12-06) ----
export type NoticeScope = "all" | "students" | "staff" | "courses";
export type NoticeTr = Record<string, { title: string; body: string }>;
export type CourseName = { id: string; name: string };
export type Notice = {
  id: string; scope: NoticeScope; course_ids: string[]; title: string; body: string; tr: NoticeTr;
  pinned: boolean; important: boolean; publish_at: string; ends_on: string | null; published: boolean;
  photos: number; has_file: boolean; created_by: string | null; author: string; created_at: string | null;
  seen: boolean; acked: boolean; can_edit: boolean; unread: boolean;
};
export type NoticeStatus = { total: number; seen: number; acked: number; by: "ack" | "seen"; left: string[] };
export type NoticeFull = Notice & {
  photo_urls: string[]; photo_paths: string[]; file: { name: string; url: string } | null; courses: CourseName[];
  can_status: boolean; status?: NoticeStatus;
};
export type EventKind = "class" | "event" | "holiday" | "other" | "exam" | "cert";
export type ScheduleItem = {
  id: string; kind: EventKind; auto: "exam" | "cert" | "kr" | null; title: string; note: string; tr: NoticeTr;
  day: string; start_time: string; end_time: string; place: string; courses: CourseName[]; can_edit: boolean;
  weekly?: boolean; until?: string | null; end_day?: string | null; first_day?: string; notice_id?: string | null; remind?: boolean;
};
export type ScheduleView = {
  items: ScheduleItem[]; duty: { course: string; names: string[]; week: string }[]; today: string;
  can_write: boolean; can_holiday: boolean; courses: CourseName[];
};
export type EventInput = {
  kind: "class" | "event" | "holiday" | "other"; title: string; note: string; day: string; end_day: string | null;
  start_time: string; end_time: string; place: string; course_ids: string[]; weekly: boolean; until: string | null;
  notice_id: string | null; remind: boolean;
};
export type NoticeHome = { on: false } | {
  on: true; notices: Notice[]; unread: number; events: ScheduleItem[]; today: string; can_write: boolean;
};
export type NoticeSettings = {
  on: boolean; teacher_write: boolean; translate: boolean; holidays: boolean; holiday_pause: boolean;
  remind_eve: string; remind_morning: string; remind_unread: boolean; unread_time: string;
};
export type NoticeInput = {
  scope: NoticeScope; course_ids: string[]; title: string; body: string; pinned: boolean; important: boolean;
  publish_at: string; ends_on: string;
};

export const getNoticeOn = () => request<{ on: boolean; can_write: boolean }>("/notice/on", {}, 20000);
export const getNoticeHome = () => request<NoticeHome>("/notice/home", {}, 20000);
export const getNotices = (past = false) =>
  request<{ items: Notice[]; can_write: boolean; courses: CourseName[] }>(`/notices${past ? "?past=1" : ""}`, {}, BOARD_TIMEOUT);
export const getNotice = (id: string) => request<NoticeFull>(`/notices/${id}`, {}, 30000);
export const ackNotice = (id: string) => request<{ ok: boolean }>(`/notices/${id}/ack`, { method: "POST" });
export const remindNotice = (id: string) => request<{ sent: number }>(`/notices/${id}/remind`, { method: "POST" });
export const deleteNotice = (id: string) => request<{ ok: boolean }>(`/notices/${id}`, { method: "DELETE" });
/** 공지 쓰기·고치기 (사진 최대 5장, PDF 하나). id 가 있으면 고치기: keep = 남길 사진 경로, keepFile = PDF 남기기 */
export const saveNotice = (
  v: NoticeInput,
  photos: PickedFile[],
  file: PickedFile | null,
  edit?: { id: string; keep: string[]; keepFile: boolean },
) =>
  sendForm<Notice>(
    edit ? `/notices/${edit.id}` : "/notices",
    {
      scope: v.scope, course_ids: v.course_ids.join(","), title: v.title, body: v.body, pinned: v.pinned ? "1" : "",
      important: v.important ? "1" : "", publish_at: v.publish_at, ends_on: v.ends_on,
      ...(edit ? { keep_photos: edit.keep.join(","), keep_file: edit.keepFile ? "1" : "0" } : {}),
    },
    [...photos.map((f) => ({ field: "photos", f })), ...(file ? [{ field: "file", f: file }] : [])],
  );
export const getSchedule = (start: string, end: string) => request<ScheduleView>(`/schedule?start=${start}&end=${end}`, {}, BOARD_TIMEOUT);
export const getEvent = (id: string) => request<EventInput & { id: string }>(`/schedule/${id}`);
export const saveEvent = (v: EventInput, id?: string) =>
  request<{ ok: boolean; id?: string }>(id ? `/schedule/${id}` : "/schedule", json(id ? "PUT" : "POST", v));
export const deleteEvent = (id: string) => request<{ ok: boolean }>(`/schedule/${id}`, { method: "DELETE" });
export const getNoticeSettings = () => request<NoticeSettings>("/notice/settings");
export const saveNoticeSettings = (v: NoticeSettings) => request<NoticeSettings>("/notice/settings", json("PUT", v));

/** 공지·일정 오류 코드 → 번역 열쇠 */
export function noticeErrorKey(e: unknown): string {
  const code = e instanceof NetworkError ? String(e.detail?.code ?? "") : "";
  const known = ["notice_off", "own_course_only", "pick_course", "title_required", "too_many_photos", "pdf_only", "photo_too_large",
    "file_too_large", "bad_time", "bad_day", "bad_range", "staff_only_kind", "forbidden", "not_found"];
  if (known.includes(code)) return `nb_err_${code}`;
  return "error_network";
}

// ---- 결과물 PDF (공유·저장, 2026-12-11) ----

/** PDF 한 장에 들어가는 칸: h 소제목 · p 글 · small 작은 글 · kv 이름-값 표 · table 표 · img 사진 · list 점 목록 · line 띄우기 */
export type DocBlock =
  | { t: "h" | "p" | "small"; x: string }
  | { t: "kv"; rows: (string | number | null)[][]; w?: number[] }
  | { t: "table"; head?: string[]; rows: (string | number | null)[][]; w?: number[] }
  | { t: "img"; url: string; cap?: string }
  | { t: "list"; items: string[] }
  | { t: "line" };

export type DocSpec = { title: string; sub?: string; file?: string; footer?: string; landscape?: boolean; blocks: DocBlock[] };

/** 화면 내용을 PDF 로 만들고 10분짜리 내려받기 주소를 받는다 */
export const makeDocPdf = (d: DocSpec) =>
  request<{ path: string; name: string; expires_at: number }>("/docs/pdf", json("POST", d), 60000);

// ---- 문의하기: 오류 문의 · 개선·건의 · 자주 묻는 질문 (2026-12-12, step55) ----

export type FeedbackKind = "bug" | "idea" | "question";
export type FeedbackStatus = "new" | "seen" | "fixed" | "answered" | "review" | "planned" | "done" | "declined";
export type FeedbackTr = Record<string, { title?: string; body?: string }>;
export type FeedbackBrief = {
  id: string;
  no: number | null;
  kind: FeedbackKind;
  area: string;
  title: string;
  body: string;
  lang: string;
  tr: FeedbackTr;
  status: FeedbackStatus;
  votes: number;
  closed: boolean;
  fixed_in: string;
  closed_at: string | null;
  created_at: string;
  mine: boolean;
  voted: boolean;
  photos: number;
  comments: number;
};
export type FeedbackComment = {
  id: string;
  /** answer 답 · fixed 고친 내용 · setting 설정 문제였어요 · status 상태만 바뀜 · merged 다른 글로 합쳐짐 */
  kind: "answer" | "fixed" | "setting" | "status" | "merged";
  body: string;
  tr: FeedbackTr;
  go: string;
  created_at: string;
  by: string;
};
/** 자동으로 붙는 정보: 앱 버전·화면 버전·지금 화면·최근 화면·기종·OS·언어·오류 문구 */
export type FeedbackInfo = { app_ver?: string; build?: string; screen?: string; recent?: string[]; device?: string; os?: string; lang?: string; err?: string };
export type FeedbackFull = Omit<FeedbackBrief, "comments"> & {
  comments: FeedbackComment[];
  can_manage: boolean;
  can_delete: boolean;
  faq_id: string | null;
  merged_into: string | null;
  merged_no?: number | null;
  photo_urls?: string[];
  photos_gone?: boolean;
  info?: FeedbackInfo;
  author?: { name: string; role: string };
  voters?: number;
  merged?: { id: string; no: number | null; title: string }[];
};
export type FeedbackList = { open: FeedbackBrief[]; recent: FeedbackBrief[]; mine: FeedbackBrief[]; manage: boolean; new: number };
export type Faq = {
  id: string;
  question: string;
  answer: string;
  tr: FeedbackTr;
  go: string;
  asked: number;
  helpful: number;
  hidden: boolean;
  same: boolean;
  was_helpful: boolean;
};
export type FeedbackSettings = {
  on: boolean;
  notify_admin: boolean;
  daily_limit: number;
  max_photos: number;
  photo_keep_days: number;
  done_show_days: number;
  translate: boolean;
  similar_ai: boolean;
  weekly: boolean;
  weekly_time: string;
  collect_errors: boolean;
  /** 앱을 고쳐 모두에게 보낼 때 자동 댓글을 다는 열쇠가 서버에 있는지 */
  hook_ready?: boolean;
};
export type ServerErrorRow = { path: string; code: string; count: number; last_at: string; message: string };

export const getFeedbackOn = () => request<{ on: boolean; manage: boolean; max_photos: number }>("/feedback/on", {}, 15000);
export const getFeedbackList = (kind: FeedbackKind, all = false) =>
  request<FeedbackList>(`/feedback?kind=${kind}${all ? "&all=1" : ""}`, {}, BOARD_TIMEOUT);
export const getFeedback = (id: string) => request<FeedbackFull>(`/feedback/${id}`, {}, BOARD_TIMEOUT);
export const findSimilarFeedback = (v: { kind: FeedbackKind; title: string; body: string; lang: string }) =>
  request<{ posts: FeedbackBrief[]; faqs: Faq[] }>("/feedback/similar", json("POST", v), 45000);
export const sendFeedback = (v: { kind: FeedbackKind; area: string; title: string; body: string; lang: string; info: FeedbackInfo }, photos: PickedFile[]) =>
  sendForm<FeedbackBrief>(
    "/feedback",
    { kind: v.kind, area: v.area, title: v.title, body: v.body, lang: v.lang, info: JSON.stringify(v.info) },
    photos.map((f) => ({ field: "photos", f })),
  );
export const voteFeedback = (id: string) => request<{ voted: boolean; votes: number }>(`/feedback/${id}/vote`, { method: "POST" });
export const deleteFeedback = (id: string) => request<{ ok: boolean }>(`/feedback/${id}`, { method: "DELETE" });
export const setFeedbackStatus = (
  id: string,
  v: { status: FeedbackStatus; comment?: string; comment_kind?: "answer" | "fixed" | "setting"; go?: string; fixed_in?: string; notify?: boolean },
) => request<FeedbackFull>(`/feedback/${id}/status`, json("PUT", v), 60000);
export const mergeFeedback = (id: string, into_no: number) =>
  request<{ ok: boolean; into: string; votes: number }>(`/feedback/${id}/merge`, json("POST", { into_no }));
export const feedbackToFaq = (id: string, v: { faq_id?: string; question?: string; answer?: string; go?: string }) =>
  request<{ ok: boolean; faq_id: string }>(`/feedback/${id}/faq`, json("POST", v), 60000);
export const askWeldyFirst = (text: string, lang: string) =>
  request<{ reply: string; key: string | null; params: Record<string, string | number>; go: string | null; left: number | null }>(
    "/feedback/weldy",
    json("POST", { text, lang }),
    60000,
  );
export const getFaqs = () => request<{ items: Faq[]; questions: FeedbackBrief[]; manage: boolean }>("/faqs", {}, BOARD_TIMEOUT);
export const markFaq = (id: string, kind: "same" | "helpful") =>
  request<{ on: boolean; asked: number; helpful: number }>(`/faqs/${id}/mark?kind=${kind}`, { method: "POST" });
export const saveFaq = (id: string | null, v: { question: string; answer: string; go: string; hidden: boolean }) =>
  request<Faq>(id ? `/faqs/${id}` : "/faqs", json(id ? "PUT" : "POST", v), 60000);
export const deleteFaq = (id: string) => request<{ ok: boolean }>(`/faqs/${id}`, { method: "DELETE" });
export const getFeedbackSettings = () => request<FeedbackSettings>("/feedback/settings");
export const saveFeedbackSettings = (v: FeedbackSettings) => request<FeedbackSettings>("/feedback/settings", json("PUT", v));
export const getServerErrors = (days = 7) => request<{ items: ServerErrorRow[]; days: number }>(`/feedback-errors?days=${days}`);

/** 문의하기 오류 코드 → 번역 열쇠 */
export function feedbackErrorKey(e: unknown): string {
  const code = e instanceof NetworkError ? String(e.detail?.code ?? "") : "";
  const known = ["feedback_off", "title_required", "too_many_photos", "photo_too_large", "image_read_failed", "feedback_limit", "own_post",
    "bad_status", "bad_go", "bad_merge", "kind_differs", "merged", "bad_time", "forbidden", "not_found"];
  if (known.includes(code)) return `fb_err_${code}`;
  return "error_network";
}

// ---- 메뉴 정리 2단계 (1222-menu4): 관리자가 꺼 둔 기능 (메뉴에서 숨기기) ----
export type MenuFlagKey = "lesson" | "meeting" | "attendance" | "safety" | "notice" | "cert" | "portfolio";
export const getMenuFlags = () => request<{ on: Record<MenuFlagKey, boolean> }>("/menu/flags", {}, 10000);
