import Ionicons from "@expo/vector-icons/Ionicons";
import { Image } from "expo-image";
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type ScrollViewInstance } from "react-native";
import { useTranslation } from "react-i18next";

import { Avatar } from "@/components/Avatar";
import { ClassJudgmentCard } from "@/components/ClassJudgmentCard";
import { FilletCard } from "@/components/FilletCard";
import { Spot } from "@/components/Guide";
import { AppButton, Body, Card, Chips, Screen, SectionTitle } from "@/components/ui";
import { ZoomImage } from "@/components/ZoomImage";
import { getSubmission, heightMeasured, timingStages, listStudentSubmissions, listSubmissions, statusKey, type PhotoCheck, type ReportResponse, type ScoreInfo, type Submission, type SubmissionListItem } from "@/lib/api";
import { AiReport } from "@/screens/AiReport";
import { ShareSave } from "@/components/ShareSave";
import { historyDoc, weldResultDoc } from "@/lib/docs";
import { Cumulative, RecordLegend, RecordRow } from "@/screens/Cumulative";
import { FilletLaserTabs } from "@/screens/FilletCharts";
import { ResultCharts } from "@/screens/ResultCharts";
import { ResultSocial } from "@/screens/ResultSocial";
import { useGuide } from "@/lib/guide";
import { useSession } from "@/state/session";
import { colors, radius, scoreColor, space } from "@/theme";

type Tab = "metrics" | "report";
type Side = "front" | "back";

/** sec: 방금 분석을 마치고 들어왔을 때, [분석 시작]부터 결과까지 걸린 초 */
export function RealResult({ id, focus, sec }: { id: string; focus?: string; sec?: string }) {
  const { t, i18n } = useTranslation();
  const { user } = useSession();
  const scrollRef = useRef<ScrollViewInstance | null>(null);
  const scrolled = useRef(false);
  const [tab, setTab] = useState<Tab>("metrics");
  const [side, setSide] = useState<Side>("front");
  const [reportOpened, setReportOpened] = useState(false);
  const [data, setData] = useState<Submission | null>(null);
  const [failed, setFailed] = useState(false);
  const [zoom, setZoom] = useState(false);
  const [photoZoom, setPhotoZoom] = useState(false);
  const [timeOpen, setTimeOpen] = useState(false);
  const [history, setHistory] = useState<SubmissionListItem[] | null>(null);
  const [report, setReport] = useState<ReportResponse | null>(null);
  // 예시 결과 (웰디 사용법 안내의 '예시 사진으로 연습 분석'): 기록·랭킹·댓글·지난 분석 없이
  const sample = id === "sample";
  useGuide(`${user?.role ?? "student"}.result`, !!data);

  useEffect(() => {
    let alive = true;
    getSubmission(id)
      .then((d) => {
        if (!alive) return;
        setData(d);
        if (id === "sample") return setHistory([]);
        // 누적 분석·지난 분석 목록용: 교사 등이 학생 결과를 볼 때는 그 학생의 기록
        // (실패해도 이번 결과는 보이게 조용히 넘어감)
        const owner = d.owner_name ? d.user_id : undefined;
        (owner ? listStudentSubmissions(owner) : listSubmissions())
          .then((r) => alive && setHistory(r))
          .catch(() => alive && setHistory([]));
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [id]);

  if (failed) {
    return (
      <Screen>
        <Text style={styles.error}>{t("error_network")}</Text>
      </Screen>
    );
  }
  if (!data) {
    return (
      <Screen>
        <ActivityIndicator color={colors.primary} />
      </Screen>
    );
  }

  // 이면 탭이면 이면 결과로 같은 화면을 그린다 (점수·랭킹·누적 분석·댓글은 정면 기록 기준)
  const back = data.back;
  const view =
    side === "back" && back
      ? { status: back.status, result: back.result, photo_url: back.photo_url, check_url: back.check_url, class_judgment: back.class_judgment }
      : { status: data.status, result: data.result, photo_url: data.photo_url, check_url: data.check_url, class_judgment: data.class_judgment };
  const res = view.result;
  const bead = res?.bead;
  const date = new Date(data.created_at).toLocaleString(i18n.language);
  const pipe = data.work_type === "pipe";
  const info = [
    pipe ? t("work_pipe") : null,
    data.process,
    data.position,
    data.material,
    pipe && data.pipe_od_mm ? t("pipe_odShort", { od: data.pipe_od_mm }) : null,
  ]
    .filter(Boolean)
    .join(" · ");
  // 찍을 때 넣은 값 한 줄 (사진 보기 아래): 공정 · 자세 · 재질 · 기준 쇳조각 두께(높이를 잰 기록만)
  const blockMm = view.result?.height?.block_mm;
  const inputLine = [
    data.process ? `${t("upload_process")} ${data.process}` : null,
    data.position ? `${t("upload_position")} ${data.position}` : null,
    data.material ? `${t("upload_material")} ${data.material}` : null,
    blockMm ? `${t("laser_block")} ${blockMm} mm` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  // 찍은 사진(화면용으로 줄인 사진) 크게 보기: 정면·이면 중 지금 보고 있는 쪽
  const photoView = view.photo_url ? (
    <>
      <AppButton label={t("result_photoView")} icon="image-outline" variant="secondary" onPress={() => setPhotoZoom(true)} />
      {inputLine ? <Text style={styles.note}>{inputLine}</Text> : null}
      <ZoomImage uri={view.photo_url} visible={photoZoom} onClose={() => setPhotoZoom(false)} />
    </>
  ) : null;
  // 다시 찍기: 내 실습 사진일 때만 (교사가 학생 결과를 볼 때·예시·평가 사진은 빼고)
  const canRetake = !data.owner_name && !sample && !data.eval;
  const retake = () => router.replace(user?.role === "teacher" ? "/teacher/upload" : "/student/upload");
  // 분석에 걸린 시간: 기록에 남은 값이 먼저, 없으면 방금 분석하고 넘어올 때 받은 값
  const timing = data.result?.timing;
  const totalSec = timing?.total_ms ? Math.max(1, Math.round(timing.total_ms / 1000)) : Number(sec) > 0 ? Number(sec) : 0;
  const timeRows = timing?.total_ms ? timingStages(timing) : [];
  const hasCrack = !!res?.defects?.some((d) => d.type.toLowerCase().includes("crack"));
  // 같은 사진이라 저장된 결과를 다시 쓴 분석인지, 어느 모델·분석 버전으로 분석했는지 (교사·행정·관리자에게만 버전)
  const fp = res?.fingerprint;
  // 평판 필렛 레이저 단면 (정면만)
  // 필렛 점수(치수·형상 탭)가 있으면 카드는 다시 찍기 안내 때만 (예전 기록은 그대로 카드)
  const filletTabs = data.score?.kind === "fillet" && res?.fillet?.status === "ok";
  // 비드를 못 찾았어도 레이저 단면이 잡혔으면 치수·형상 탭만 (박사 2026-12-20)
  const laserTabs = side === "front" && res?.fillet?.status === "ok" && data.laser_score?.parts ? (
    <FilletLaserTabs f={res.fillet} parts={data.laser_score.parts} />
  ) : null;
  const filletCard = laserTabs ?? (side === "front" && res?.fillet && !filletTabs ? <FilletCard f={res.fillet} onRetake={canRetake ? retake : undefined} /> : null);

  return (
    <Screen scrollRef={scrollRef}>
      <View>
        {data.owner_name ? (
          <Pressable onPress={() => data.user_id && router.push({ pathname: "/student-view/[id]", params: { id: data.user_id } })}>
            <View style={styles.ownerRow}>
              <Avatar url={data.owner_avatar_url} cacheKey={data.owner_avatar_key} name={data.owner_name} size={26} />
              <Text style={styles.owner}>{t("result_ownerOf", { name: data.owner_name })} ›</Text>
            </View>
          </Pressable>
        ) : null}
        <Text style={styles.title}>{info || t("result_title")}</Text>
        <Text style={styles.meta}>{sample ? t("gd_sampleMeta") : date}</Text>
        {totalSec > 0 ? (
          <Pressable onPress={() => setTimeOpen((o) => !o)} disabled={!timeRows.length} hitSlop={8}>
            <View style={styles.secRow}>
              <Ionicons name="timer-outline" size={16} color={colors.primary} />
              <Text style={styles.sec}>{t("result_totalSec", { n: totalSec })}</Text>
              {timeRows.length ? <Ionicons name={timeOpen ? "chevron-up" : "chevron-down"} size={16} color={colors.primary} /> : null}
            </View>
          </Pressable>
        ) : null}
        {timeOpen && timeRows.length ? (
          <View style={styles.timeBox}>
            {timing?.queued ? <Text style={styles.timeNote}>{t("result_timeQueued")}</Text> : null}
            {timeRows.map((x) => (
              <View key={x.stage} style={styles.timeRow}>
                <Text style={styles.timeLabel}>{t(x.stage === "measure" && data.result?.height ? "stage_measure_h" : `stage_${x.stage}`)}</Text>
                <Text style={styles.timeValue}>{x.ms < 1000 ? t("upload_secUnder1") : t("upload_sec", { n: Math.round(x.ms / 1000) })}</Text>
              </View>
            ))}
          </View>
        ) : null}
        {fp?.reused ? (
          <View style={styles.reusedRow}>
            <Ionicons name="copy-outline" size={15} color={colors.primary} />
            <Text style={styles.reusedText}>{t("result_reused")}</Text>
          </View>
        ) : null}
        {fp?.same_photo && user?.role && user.role !== "student" ? (
          <View style={styles.samePhotoRow}>
            <Ionicons name="images-outline" size={15} color={colors.primary} />
            <Text style={styles.samePhotoText}>
              {t("result_samePhoto", { count: fp.same_photo.others, date: (fp.same_photo.first_at ?? "").slice(0, 10) || "-" })}
            </Text>
          </View>
        ) : null}
        {fp?.vision_model && user?.role && user.role !== "student" ? (
          <Text style={styles.analysisInfo}>{t("result_analysisInfo", { model: fp.vision_model, ver: fp.analysis_version ?? "-" })}</Text>
        ) : null}
      </View>
      {sample ? (
        <Card style={styles.sampleCard}>
          <Text style={styles.sampleTitle}>{t("gd_sampleTitle")}</Text>
          <Body>{t("gd_sampleBody")}</Body>
          <AppButton label={t("gd_sampleMine")} icon="camera-outline" onPress={() => router.replace("/student/upload")} />
        </Card>
      ) : null}

      {data.eval ? (
        <View style={[styles.evalBox, data.eval.status === "confirmed" && { backgroundColor: colors.successDim, borderColor: colors.success }]}>
          <Ionicons name="ribbon-outline" size={20} color={data.eval.status === "confirmed" ? colors.success : colors.primary} />
          <Text style={styles.evalText}>
            {data.eval.status === "confirmed"
              ? t("as_result_confirmed", { n: data.eval.score ?? 0 })
              : data.eval.status === "excluded"
                ? t("as_result_excluded")
                : t("as_result_pending")}
            {data.eval.specimen_no ? `  ·  ${t("as_specimenN", { n: data.eval.specimen_no })}` : ""}
          </Text>
        </View>
      ) : null}

      {data.status === "ok" ? (
        <Spot id="result.score">
          <ScoreSummary sc={side === "back" && back ? back.score : data.score} />
        </Spot>
      ) : null}

      {back ? (
        <View style={styles.sideRow}>
          {(["front", "back"] as const).map((v) => {
            const on = side === v;
            return (
              <Pressable
                key={v}
                onPress={() => setSide(v)}
                style={[styles.sideBtn, on && styles.sideBtnOn]}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
              >
                <Text style={[styles.sideText, on && styles.sideTextOn]}>{t(v === "front" ? "side_front" : "side_back")}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      {back && side === "back" ? <Text style={styles.sideHint}>{t("side_backHint")}</Text> : null}
      {back && side === "back" && back.result?.back_check ? <BackCheckCard c={back.result.back_check} /> : null}

      {sample ? null : (
        <Spot id="result.tabs">
          <Chips<Tab>
            options={[
              { value: "metrics", label: t("result_tabMetrics") },
              { value: "report", label: t("result_tabReport") },
            ]}
            value={tab}
            onChange={(v) => {
              setTab(v);
              if (v === "report") setReportOpened(true);
            }}
          />
        </Spot>
      )}

      {/* AI 리포트: 탭을 처음 열 때 만들고, 다른 탭에 갔다 와도 다시 부르지 않게 숨겨 둔다 */}
      {reportOpened ? (
        <View style={{ gap: space.md, display: tab === "report" ? "flex" : "none" }}>
          <AiReport
            sid={data.id}
            score={data.score}
            classJudgment={data.class_judgment}
            side={side}
            back={back ? { score: back.score, classJudgment: back.class_judgment } : undefined}
            onData={setReport}
          />
        </View>
      ) : null}
      {tab === "report" ? null : view.status !== "ok" ? (
        <>
          <Card>
            <Text style={styles.error}>{t(statusKey(view.status, data.created_at))}</Text>
            {res?.hint === "laser_on_marker" ? <Body>{t("laser_onMarker")}</Body> : null}
          </Card>
          {filletCard}
          <PhotoCheckCard check={res?.photo_check} />
          {view.photo_url ? <Image source={{ uri: view.photo_url }} style={styles.image} contentFit="contain" /> : null}
          {inputLine ? <Text style={styles.note}>{inputLine}</Text> : null}
          {!data.owner_name ? (
            <AppButton
              label={t("result_tryAgain")}
              icon="camera-outline"
              onPress={() => router.replace(user?.role === "teacher" ? "/teacher/upload" : "/student/upload")}
            />
          ) : null}
        </>
      ) : (
        <>
          {pipe && bead?.pipe ? (
            <Card>
              <Text style={styles.pipeTitle}>{t("pipe_zoneTitle")}</Text>
              <Text style={styles.pipeText}>{t("pipe_zoneText", { od: bead.pipe.od_mm, arc: bead.pipe.zone_arc_mm.toFixed(0) })}</Text>
              {data.position?.endsWith("F") ? <Text style={styles.pipeWarn}>{t("pipe_filletTemp")}</Text> : null}
            </Card>
          ) : null}
          {filletCard}
          <PhotoCheckCard check={res?.photo_check} onRetake={canRetake ? retake : undefined} />
          {res?.detections?.laser_retry === "found" || res?.detections?.crop_retry === "found" || res?.detections?.marker_laser === "found" ? (
            <Card style={styles.noticeCard}>
              <Text style={styles.noticeTitle}>{t("notice_title")}</Text>
              {res.detections.marker_laser === "found" ? <Body>{t("notice_marker_laser")}</Body> : null}
              {res.detections.laser_retry === "found" ? <Body>{t("notice_laser_retry")}</Body> : null}
              {res.detections.crop_retry === "found" ? <Body>{t("notice_crop_retry")}</Body> : null}
            </Card>
          ) : null}
          {res?.outline_review?.status === "check" ? (
            <Card style={styles.outlineCard}>
              <Text style={styles.outlineTitle}>{t("outline_checkTitle")}</Text>
              <Body>
                {t(`outline_reason_${res.outline_review.reason ?? "other"}`, { defaultValue: t("outline_reason_other") })}
                {res.outline_review.where && res.outline_review.where !== "none"
                  ? ` (${t(`outline_where_${res.outline_review.where}`)})`
                  : ""}
              </Body>
              <Text style={styles.note}>{t("outline_checkNote")}</Text>
            </Card>
          ) : null}
          {res ? (
            <Spot id="result.chart">
              <ResultCharts result={res} checkUrl={view.check_url} score={side === "back" && back ? back.score : data.score} />
            </Spot>
          ) : null}
          {view.check_url && !res?.check_layout ? (
            <Text style={styles.caption}>{t("result_checkImage")}</Text>
          ) : null}
          {view.check_url && !res?.check_layout ? (
            <>
              <Pressable onPress={() => setZoom(true)}>
                <Image source={{ uri: view.check_url }} style={styles.image} contentFit="contain" />
              </Pressable>
              <Text style={styles.note}>{t("result_tapToZoom")}</Text>
              <ZoomImage uri={view.check_url} visible={zoom} onClose={() => setZoom(false)} />
            </>
          ) : null}
          {photoView}
          {hasCrack ? (
            <Card style={styles.crackCard}>
              <Text style={styles.crackTitle}>{t("crack_checkTitle")}</Text>
              <Body>{t("crack_checkText")}</Body>
            </Card>
          ) : null}
          <Text style={styles.note}>{t("result_defectNote")}</Text>
          {view.class_judgment ? <ClassJudgmentCard cj={view.class_judgment} /> : null}
          {res?.warnings?.length ? (
            <Card>
              <Text style={styles.warnTitle}>{t("result_warnings")}</Text>
              {res.warnings.map((w) => (
                <Body key={w}>• {i18n.exists(`warn_${w}`) ? t(`warn_${w}`) : w}</Body>
              ))}
            </Card>
          ) : null}
          <Text style={styles.note}>{t("result_measureNote")}</Text>
          <Text style={styles.note}>{t("result_betaNote")}</Text>
        </>
      )}
      {view.status === "ok" ? (
        <ShareSave
          label={t("sh_resultPdf")}
          cacheKey={`${side}|${report ? i18n.language : ""}`}
          doc={() => weldResultDoc(data, side, t, info, report)}
        />
      ) : null}
      {tab === "metrics" && view.status === "ok" && !report && data.can_report !== false ? <Text style={styles.note}>{t("sh_reportHint")}</Text> : null}
      {data.status === "ok" && !sample ? (
        <Spot id="result.social">
        <View
          onLayout={(e) => {
            // 알림에서 왔으면 댓글 쪽으로 바로 내려 준다 (한 번만)
            if (focus === "comments" && !scrolled.current) {
              scrolled.current = true;
              const y = e.nativeEvent.layout.y;
              setTimeout(() => scrollRef.current?.scrollTo({ y: Math.max(0, y - 8), animated: true }), 300);
            }
          }}
        >
          <ResultSocial sid={data.id} />
        </View>
        </Spot>
      ) : null}
      {tab === "metrics" && !sample ? <History data={data} history={history} /> : null}
      {/* 맨 아래가 휴대폰 버튼 줄에 붙지 않게 여백 */}
      <View style={{ height: 32 }} />
    </Screen>
  );
}

/** 결과 화면 아래: 누적 분석 + 지난 분석 목록. 기본은 올린 분석 전체, 공정·자세로 좁혀 볼 수 있음 */
function History({ data, history }: { data: Submission; history: SubmissionListItem[] | null }) {
  const { t } = useTranslation();
  const [proc, setProc] = useState("");
  const [pos, setPos] = useState("");
  if (history == null) return <ActivityIndicator color={colors.primary} />;
  const all = [...history].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const uniq = (f: (r: SubmissionListItem) => string | null) =>
    [...new Set(all.map(f).filter((v): v is string => !!v))].sort();
  const procs = uniq((r) => r.process);
  const poss = uniq((r) => r.position);
  const shown = all.filter((r) => (!proc || r.process === proc) && (!pos || r.position === pos));
  const ok = shown.filter((r) => r.status === "ok");
  const group = [proc, pos].filter(Boolean).join(" · ") || t("cum_all");
  const filtered = !!(proc || pos);
  const chipRow = (label: string, values: string[], value: string, set: (v: string) => void) =>
    values.length > 1 || value ? (
      <View style={{ gap: 4 }}>
        <Text style={styles.filterLabel}>{label}</Text>
        <Chips<string>
          options={[{ value: "", label: t("cum_all") }, ...values.map((v) => ({ value: v, label: v }))]}
          value={value}
          onChange={set}
        />
      </View>
    ) : null;
  const filter =
    procs.length > 1 || poss.length > 1 || filtered ? (
      <View style={{ gap: space.sm, marginBottom: space.sm }}>
        {chipRow(t("cum_filterProcess"), procs, proc, setProc)}
        {chipRow(t("cum_filterPosition"), poss, pos, setPos)}
      </View>
    ) : null;
  const showCum = ok.length > 0 || filtered;
  return (
    <>
      {showCum ? <Cumulative rows={ok} currentId={data.id} group={group} filter={filter} /> : null}
      {shown.length ? <ShareSave label={`${t("records_analysis")} · ${group}`} cacheKey={`${group}|${shown.length}`} doc={() => historyDoc(shown, group, t, data.owner_name)} /> : null}
      {shown.length ? (
        <>
          <SectionTitle>{t("cum_pastTitle", { group })}</SectionTitle>
          {!showCum && filter ? <Card>{filter}</Card> : null}
          <RecordLegend />
          {[...shown].reverse().map((r) => (
            <RecordRow key={r.id} r={r} current={r.id === data.id} showInfo />
          ))}
        </>
      ) : null}
    </>
  );
}

/** 맨 위 점수 요약: 큰 점수 + AI 예비판정 + 점수 나눔 (폭 균일·직진도·결함) */
function ScoreSummary({ sc }: { sc?: ScoreInfo | null }) {
  const { t } = useTranslation();
  if (!sc) return null;
  const c = scoreColor(sc.score);
  const pass = sc.verdict === "pass";
  const fl = sc.kind === "fillet";
  const parts = [
    ...(fl && sc.parts.size ? [{ k: "size", label: t("flt_tabSize"), p: sc.parts.size }] : []),
    ...(fl && sc.parts.shape ? [{ k: "shape", label: t("flt_tabShape"), p: sc.parts.shape }] : []),
    // 필렛 점수의 width 는 max 0 (예전 앱용 자리) → 숨김
    ...(sc.parts.width.max > 0 ? [{ k: "width", label: t("dot_width"), p: sc.parts.width }] : []),
    { k: "straight", label: t("dot_straight"), p: sc.parts.straight },
    ...(sc.parts.height && heightMeasured(sc.parts.height) ? [{ k: "height", label: t("laser_part"), p: sc.parts.height }] : []),
    { k: "defects", label: t("dot_defects"), p: sc.parts.defects },
  ];
  const noHeight = !!sc.parts.height && !heightMeasured(sc.parts.height) && sc.parts.height.enabled;
  return (
    <Card style={styles.sumCard}>
      <View style={styles.sumTop}>
        <Text style={[styles.sumScore, { color: c }]}>
          {sc.score}
          <Text style={styles.sumUnit}> {t("hm_points")}</Text>
        </Text>
        <View style={{ flex: 1, alignItems: "flex-end", gap: 4 }}>
          <Text style={styles.sumLabel}>{t("report_verdictLabel")}</Text>
          <View style={[styles.sumPill, { backgroundColor: pass ? colors.successDim : colors.dangerDim }]}>
            <Text style={[styles.sumPillText, { color: pass ? colors.success : colors.danger }]}>{t(pass ? "report_pass" : "report_fail")}</Text>
          </View>
        </View>
      </View>
      <View style={styles.sumParts}>
        {parts.map(({ k, label, p }) => (
          <View key={k} style={styles.sumPart}>
            <Text style={styles.sumPartVal}>
              {p.points}
              <Text style={styles.sumPartMax}>/{p.max}</Text>
            </Text>
            <Text style={styles.sumLabel}>{label}</Text>
          </View>
        ))}
        {noHeight ? (
          <View style={styles.sumPart}>
            <Text style={[styles.sumPartVal, { fontSize: 15, color: colors.muted }]}>—</Text>
            <Text style={styles.sumLabel}>{t("laser_notMeasured")}</Text>
          </View>
        ) : null}
      </View>
      {noHeight ? <Text style={styles.sumNote}>{t("laser_scaledNote")}</Text> : null}
      <Text style={styles.sumNote}>{t("result_scoreTabHint", { tab: t("result_tabReport") })}</Text>
    </Card>
  );
}

/** 사진 검사 결과: 멀리서·기울여·흔들려·반사된 사진이면 이유와 고치는 법, 다시 찍기 단추 */
function PhotoCheckCard({ check, onRetake }: { check?: PhotoCheck; onRetake?: () => void }) {
  const { t } = useTranslation();
  const issues = check?.issues ?? [];
  if (!issues.length) return null;
  return (
    <Card style={styles.outlineCard}>
      <Text style={styles.outlineTitle}>{t("photo_checkTitle")}</Text>
      {issues.map((k) => (
        <Body key={k}>• {t(`photo_issue_${k}`, { defaultValue: k })}</Body>
      ))}
      {onRetake ? <AppButton label={t("result_tryAgain")} icon="camera-outline" variant="secondary" onPress={onRetake} /> : null}
    </Card>
  );
}

/** 이면 비드 요약 (참고값, 박사 2026-12-20 3단계): 좁아진 곳 = 용입 부족 의심, 못 찾음, 레이저 이면 높이 */
function BackCheckCard({ c }: { c: NonNullable<NonNullable<Submission["result"]>["back_check"]> }) {
  const { t } = useTranslation();
  const f1 = (v?: number | null) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(1));
  const narrow = c.narrow ?? [];
  return (
    <Card style={styles.backCard}>
      <Text style={styles.backTitle}>{t("backc_title")}</Text>
      {c.status === "not_found" ? (
        <Text style={styles.backWarn}>{t("backc_notFound")}</Text>
      ) : (
        <>
          <Text style={styles.backRow}>{t("backc_width", { mean: f1(c.width_mean_mm), min: f1(c.width_min_mm) })}</Text>
          {narrow.length ? (
            <Text style={styles.backWarn}>
              {t("backc_narrow", {
                n: narrow.length,
                lim: f1(c.narrow_limit_mm),
                list: narrow.map((x) => t("backc_range", { from: Math.round(x.from_mm), to: Math.round(x.to_mm) })).join(", "),
              })}
            </Text>
          ) : (
            <Text style={styles.backRow}>{t("backc_even")}</Text>
          )}
          {c.height_mean_mm != null ? (
            <Text style={styles.backRow}>{t("backc_height", { mean: f1(c.height_mean_mm), max: f1(c.height_max_mm) })}</Text>
          ) : (
            <Text style={styles.sideHint}>{t("backc_heightTip")}</Text>
          )}
        </>
      )}
      <Text style={styles.sideHint}>{t("backc_note")}</Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  backCard: { gap: 4 },
  backTitle: { color: colors.text, fontSize: 15, fontWeight: "600" },
  backRow: { color: colors.text, fontSize: 14, lineHeight: 20 },
  backWarn: { color: colors.danger, fontSize: 14, lineHeight: 20 },
  reusedRow: { flexDirection: "row", alignItems: "flex-start", gap: 6, marginTop: 6 },
  reusedText: { flex: 1, color: colors.primary, fontSize: 13, lineHeight: 18 },
  samePhotoRow: { flexDirection: "row", alignItems: "flex-start", gap: 6, marginTop: 6 },
  samePhotoText: { flex: 1, color: colors.text, fontSize: 12, lineHeight: 17 },
  analysisInfo: { color: colors.muted, fontSize: 12, marginTop: 4 },
  filterLabel: { color: colors.muted, fontSize: 13, fontWeight: "700" },
  sampleCard: { gap: space.sm, backgroundColor: "#EAF7F0", borderColor: "#2F9E6B", borderWidth: 1 },
  sampleTitle: { color: "#1F7A50", fontSize: 16, fontWeight: "800" },
  evalBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.primary,
    backgroundColor: colors.primaryDim,
  },
  evalText: { flex: 1, color: colors.text, fontSize: 14, fontWeight: "700", lineHeight: 20 },
  sideRow: { flexDirection: "row", gap: space.sm },
  sideBtn: {
    flex: 1,
    alignItems: "center",
    paddingVertical: 12,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  sideBtnOn: { borderColor: colors.primary, backgroundColor: colors.primaryDim },
  sideText: { color: colors.muted, fontSize: 16, fontWeight: "800" },
  sideTextOn: { color: colors.text },
  sideHint: { color: colors.muted, fontSize: 13, lineHeight: 19 },
  pipeTitle: { color: colors.text, fontSize: 14, fontWeight: "700" },
  pipeText: { color: colors.muted, fontSize: 13, lineHeight: 19 },
  pipeWarn: { color: colors.warning, fontSize: 13, lineHeight: 19 },
  owner: { color: colors.primaryText, fontWeight: "700", fontSize: 14 },
  ownerRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  title: { color: colors.text, fontSize: 20, fontWeight: "800" },
  meta: { color: colors.muted, fontSize: 13 },
  secRow: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 4 },
  timeBox: { marginTop: 6, padding: space.sm, borderRadius: 10, backgroundColor: colors.primaryDim, gap: 4, alignSelf: "flex-start", minWidth: 220 },
  timeRow: { flexDirection: "row", justifyContent: "space-between", gap: space.md },
  timeLabel: { color: colors.text, fontSize: 13 },
  timeValue: { color: colors.text, fontSize: 13, fontWeight: "700" },
  timeNote: { color: colors.muted, fontSize: 12, marginBottom: 2 },
  sec: { color: colors.primary, fontSize: 14, fontWeight: "800" },
  caption: { color: colors.muted, fontSize: 13 },
  image: { width: "100%", height: 260, borderRadius: radius.md, backgroundColor: colors.card },
  error: { color: colors.danger, fontSize: 15, lineHeight: 22 },
  warnTitle: { color: colors.warning, fontWeight: "700" },
  outlineCard: { borderColor: colors.warning, borderWidth: 1 },
  noticeCard: { borderColor: colors.primary, borderWidth: 1, gap: 4 },
  noticeTitle: { color: colors.primaryText, fontWeight: "800", fontSize: 15 },
  outlineTitle: { color: colors.warning, fontWeight: "800", fontSize: 15 },
  crackCard: { borderColor: colors.danger, borderWidth: 1 },
  crackTitle: { color: colors.danger, fontWeight: "800", fontSize: 15 },
  note: { color: colors.faint, fontSize: 13, textAlign: "center" },
  metric: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md, paddingVertical: space.md },
  metricLine: { borderTopWidth: 1, borderTopColor: colors.border },
  metricCard: { paddingVertical: space.xs, gap: 0 },
  sumCard: { gap: space.md },
  sumTop: { flexDirection: "row", alignItems: "center", gap: space.md },
  sumScore: { fontSize: 48, fontWeight: "900", lineHeight: 54 },
  sumUnit: { fontSize: 16, fontWeight: "700", color: colors.muted },
  sumLabel: { color: colors.muted, fontSize: 13 },
  sumPill: { borderRadius: 999, paddingHorizontal: space.md, paddingVertical: 4 },
  sumPillText: { fontSize: 15, fontWeight: "800" },
  sumParts: { flexDirection: "row", gap: space.sm },
  sumPart: { flex: 1, alignItems: "center", backgroundColor: colors.cardAlt, borderRadius: radius.md, paddingVertical: space.sm },
  sumPartVal: { color: colors.text, fontSize: 20, fontWeight: "800" },
  sumPartMax: { color: colors.muted, fontSize: 13, fontWeight: "600" },
  sumNote: { color: colors.faint, fontSize: 13 },
  metricLabel: { color: colors.muted, fontSize: 14, flexShrink: 1 },
  labelRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  sub: { color: colors.faint, fontSize: 13 },
  dot: { width: 12, height: 12, borderRadius: 6, borderWidth: 1, borderColor: "#555" },
  legendTitle: { color: colors.text, fontWeight: "700" },
  legendRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  legendText: { color: colors.muted, fontSize: 13, flex: 1 },
  metricValue: { color: colors.text, fontSize: 16, fontWeight: "700" },
});
