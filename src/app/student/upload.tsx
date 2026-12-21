import { Image } from "expo-image";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View, type ScrollViewInstance } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useTranslation } from "react-i18next";

import { PipeOdTable } from "@/components/PipeOdTable";
import { CameraSetupGuide, PhotoWarn, cameraGuideSeen, markCameraGuideSeen } from "@/components/PhotoCheck";
import { OutboxBanner } from "@/components/OutboxBanner";
import { ShotGuide, type ShotKind } from "@/components/ShotGuide";
import { AppButton, Body, Card, Chips, Label, Screen } from "@/components/ui";
import { Spot } from "@/components/Guide";
import { useGuide } from "@/lib/guide";
import { analyzePhoto, getAnalyzeOptions, getOpenEvals, getSafetyMe, getProgressInfo, isConnectionError, NetworkError, newJobId, saveTiming, STAGES, STAGES_FILLET, STAGES_WITH_BACK, wakeServer, type PracticeEval, type Stage, type UsualTime } from "@/lib/api";
import { assessErrorKey, evalCondition, untilTime } from "@/lib/assess";
import { isOnline } from "@/lib/netStatus";
import { addToOutbox } from "@/lib/outbox";
import { getBlockMm, parseBlockMm, setBlockMm } from "@/lib/laser";
import { checkPhoto, focal35Of, type PhotoIssue } from "@/lib/photoCheck";
import { useSession } from "@/state/session";
import { PROCESSES, WORK_TYPES, getLastWeld, getLastWorkType, positionsOf, setLastWeld, setLastWorkType, type WorkType } from "@/lib/weld";
import { colors, font, radius, space } from "@/theme";

// 공정·자세·재질 값은 영어 코드로 저장한다. 화면 표시는 국제 표준 약어(언어와 무관).

const MATERIALS = ["CS", "SS", "AL"] as const;
// 레이저 비드 높이를 관리자가 켰는지 (인터넷이 끊겼을 때 쓰려고 마지막 값을 기억)
const LASER_ON_KEY = "laser_on:v1";

// 맞대기·배관: 긴 변이 이 크기 이하인 JPEG는 찍은 파일 그대로 보낸다 (박사 2026-12-17 "정확도가 가장 중요").
// 3000px로 줄여 다시 저장하면 같은 사진인데 점수가 최대 16점, 폭이 최대 1.9mm 달라졌다 (12-17 화질 시험).
// 더 큰 사진만 이 크기로 줄이고 화질은 최고로 저장한다 (서버도 4000px 넘으면 줄인다).
const SEND_LONG_SIDE = 4000;
// 평판 필렛은 레이저 선 계산이 원본 크기(약 4000px) 기준이라 덜 줄여 보낸다 (3000으로 줄이면 각장이 틀어졌다, 12-16 시험)
const SEND_LONG_SIDE_FILLET = 4000;
/** 평판 필렛 촬영 안내 중 꼭 지킬 것 (빨간색, 박사 2026-12-17) */
const FILLET_WARN_KEYS = ["shot_filletWarn1", "shot_filletWarn2", "shot_filletWarn3"];

/** focal35: 사진 정보의 35mm 환산 초점거리 (평판 필렛만, 초광각 렌즈 알아보기) */
type Photo = { uri: string; width: number; height: number; focal35?: number; jpeg?: boolean };

/** 찍은 파일이 JPEG인지 (HEIC 등은 서버가 못 읽어 JPEG로 다시 저장해야 한다) */
function isJpeg(a: { uri: string; mimeType?: string | null }): boolean {
  if (a.mimeType) return /jpe?g/i.test(a.mimeType);
  return /\.jpe?g($|\?)/i.test(a.uri);
}

/** 평판 필렛: 크기가 맞으면 찍은 파일을 그대로 보낸다 (다시 저장하면 레이저 선 값이 틀어졌다, 12-16 시험).
 *  더 크면 줄이되 화질은 최고로 저장한다. */
async function fitFillet(p: Photo): Promise<Photo> {
  const long = Math.max(p.width, p.height);
  if (long <= SEND_LONG_SIDE_FILLET) return p;
  const ctx = ImageManipulator.manipulate(p.uri);
  ctx.resize(p.width >= p.height ? { width: SEND_LONG_SIDE_FILLET } : { height: SEND_LONG_SIDE_FILLET });
  const ref = await ctx.renderAsync();
  const out = await ref.saveAsync({ compress: 1, format: SaveFormat.JPEG });
  return { uri: out.uri, width: out.width, height: out.height, focal35: p.focal35 };
}

async function shrink(p: Photo, side = SEND_LONG_SIDE): Promise<Photo> {
  const long = Math.max(p.width, p.height);
  if (long <= side && p.jpeg) return p; // 다시 저장하지 않는다 (원본 그대로)
  const ctx = ImageManipulator.manipulate(p.uri);
  if (long > side) {
    ctx.resize(p.width >= p.height ? { width: side } : { height: side });
  }
  const ref = await ctx.renderAsync();
  const out = await ref.saveAsync({ compress: 1, format: SaveFormat.JPEG }); // 줄일 때만, 화질 최고로
  return { uri: out.uri, width: out.width, height: out.height, focal35: p.focal35 };
}

/** 열린 평가 목록을 휴대폰에 받아 둔다 (인터넷이 끊겨도 평가로 찍어 보관할 수 있게) */
const evalCacheKey = (uid?: string) => `open_evals:v1:${uid ?? "-"}`;
async function saveEvalCache(uid: string | undefined, evals: PracticeEval[]) {
  await AsyncStorage.setItem(evalCacheKey(uid), JSON.stringify(evals)).catch(() => null);
}
async function loadEvalCache(uid: string | undefined): Promise<PracticeEval[]> {
  try {
    const raw = await AsyncStorage.getItem(evalCacheKey(uid));
    const list = raw ? (JSON.parse(raw) as PracticeEval[]) : [];
    const now = Date.now();
    return list.filter((e) => !e.ends_at || Date.parse(e.ends_at) > now);
  } catch {
    return [];
  }
}

export default function UploadScreen() {
  const { t } = useTranslation();
  const { user } = useSession();
  // 평가로 올리기 (평가 E1): 지금 열린 실습 평가와 고른 평가
  const params = useLocalSearchParams<{ eval?: string }>();
  const [evals, setEvals] = useState<PracticeEval[]>([]);
  const [evalId, setEvalId] = useState<string | null>(null);
  const [specimen, setSpecimen] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [proc, setProc] = useState<string>("SMAW");
  const [pos, setPos] = useState<string>("1G");
  const [mat, setMat] = useState<string>("CS");
  const [work, setWork] = useState<WorkType>("plate");
  const [od, setOd] = useState("");
  const [odTable, setOdTable] = useState(false);
  const [photo, setPhoto] = useState<Photo | null>(null);
  // 평가 사진은 그 자리에서 앱 카메라로 찍은 것만 (사진첩에서 고른 사진이면 평가로 못 올림)
  const [fromCam, setFromCam] = useState(false);
  const [backFromCam, setBackFromCam] = useState(false);
  // 이면(뒷면) 사진: 선택. 평판 맞대기(G 자세)만
  const [backPhoto, setBackPhoto] = useState<Photo | null>(null);
  const [backPicking, setBackPicking] = useState(false);
  // 약한 와이파이 대비: 사진을 찍은(고른) 시각, 방금 보낼 사진함에 보관했다는 안내
  const [photoAt, setPhotoAt] = useState<string>(() => new Date().toISOString());
  // 잘못 찍힌 사진(초광각·작은 사진) 안내: 앞면·뒷면 따로. '그대로 쓰기'를 누르면 사라진다
  const [frontIssue, setFrontIssue] = useState<PhotoIssue | null>(null);
  const [backIssue, setBackIssue] = useState<PhotoIssue | null>(null);
  // 카메라 설정 안내: open = 보이는지, then = '확인'을 누르면 이어서 열 카메라(앞/뒤), 없으면 보기만
  const [camGuide, setCamGuide] = useState<{ then: "front" | "back" | null } | null>(null);
  const [saved, setSaved] = useState<false | "net" | "server">(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stage, setStage] = useState<Stage>("wake");
  const [uploadPct, setUploadPct] = useState(0);
  // 서버는 사진을 한 번에 한 장씩 분석한다: 줄 서서 기다릴 때 앞에 있는 사진 수 (분석 중인 1장 포함 전)
  const [waitAhead, setWaitAhead] = useState<number | null>(null);
  const poll = useRef<ReturnType<typeof setInterval> | null>(null);
  // 단계마다 걸린 시간: 각 단계에 들어간 시각을 적어 두고, 분석 중에는 0.25초마다 화면을 다시 그려 초를 센다
  const enteredAt = useRef<Partial<Record<Stage, number>>>({});
  const stageNow = useRef<Stage>("wake");
  const [clock, setClock] = useState(0);
  // 평소 걸리는 시간 (서버가 최근 분석으로 계산). 평소보다 오래 걸리면 이유를 알려 준다
  const [usual, setUsual] = useState<UsualTime | null>(null);
  useEffect(() => {
    if (!busy) return;
    const id = setInterval(() => setClock(Date.now()), 250);
    return () => clearInterval(id);
  }, [busy]);
  // 안전 점검 (관리자가 '점검 안 하면 실습 사진 막기'를 켰을 때): 오늘 보호구 점검을 안 했으면 먼저 점검
  const [safetyGate, setSafetyGate] = useState(false);
  const scrollRef = useRef<ScrollViewInstance>(null);
  // 레이저 비드 높이 (관리자가 켰을 때만): 기준 쇳조각 두께는 이 휴대폰에 기억 (바꾸기 전까지 그대로)
  const [laserOn, setLaserOn] = useState(false);
  const [blockMm, setBlockMmState] = useState(5.8);
  const [blockEdit, setBlockEdit] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      Promise.all([getAnalyzeOptions().catch(() => null), getBlockMm(), AsyncStorage.getItem(LASER_ON_KEY).catch(() => null)]).then(
        ([o, mine, cached]) => {
          if (!alive) return;
          // 인터넷이 끊겼으면 마지막으로 받은 켜짐/꺼짐으로
          const on = o ? o.height.enabled : cached === "1";
          if (o) setUsual(o.usual ?? null);
          setLaserOn(on);
          if (o) void AsyncStorage.setItem(LASER_ON_KEY, on ? "1" : "0").catch(() => null);
          setBlockMmState(mine ?? o?.height.block_mm ?? 5.8);
        },
      );
      return () => {
        alive = false;
      };
    }, []),
  );
  const saveBlock = () => {
    const v = parseBlockMm(blockEdit ?? "");
    if (v == null) {
      setError(t("laser_blockBad"));
      return;
    }
    setError(null);
    setBlockMmState(v);
    void setBlockMm(v);
    setBlockEdit(null);
  };

  // 지난번 고른 종류·공정·자세·재질로 시작
  useEffect(() => {
    Promise.all([getLastWorkType(), getLastWeld()]).then(([w, last]) => {
      setWork(w);
      if (!last) return;
      if ((PROCESSES as readonly string[]).includes(last.process)) setProc(last.process);
      if (positionsOf(w).includes(last.position)) setPos(last.position);
      if ((MATERIALS as readonly string[]).includes(last.material)) setMat(last.material);
    });
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (user?.role !== "student") return;
      let alive = true;
      getOpenEvals()
        .then((r) => {
          void saveEvalCache(user?.id, r.evals);
          return r;
        })
        // 인터넷이 끊겼으면 마지막으로 받아 둔 평가 목록으로 (보관했다 올리면 서버가 찍은 시각으로 확인)
        .catch(async () => ({ evals: await loadEvalCache(user?.id) }))
        .then((r) => {
          if (!alive) return;
          setEvals(r.evals);
          // 홈에서 평가를 눌러 들어왔으면 그 평가로 시작
          if (params.eval && r.evals.some((e) => e.id === params.eval && (e.tries_left ?? 0) > 0)) pickEval(r.evals.find((e) => e.id === params.eval)!);
          else setEvalId((cur) => (cur && r.evals.some((e) => e.id === cur && (e.tries_left ?? 0) > 0) ? cur : null));
        })
        .catch(() => null);
      return () => {
        alive = false;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [user?.role, params.eval]),
  );
  const ev = evals.find((e) => e.id === evalId) ?? null;
  useFocusEffect(
    useCallback(() => {
      if (user?.role !== "student") return;
      let alive = true;
      getSafetyMe()
        .then((d) => alive && setSafetyGate(!!(d.on && d.block_upload && d.ppe && !d.ppe.done)))
        .catch(() => null);
      return () => {
        alive = false;
      };
    }, [user?.role]),
  );

  /** 평가를 고르면 공정·자세·재질·형상을 평가 조건으로 맞춘다 */
  function pickEval(e: PracticeEval | null) {
    setError(null);
    setConfirming(false);
    if (!e) {
      setEvalId(null);
      return;
    }
    setEvalId(e.id);
    setWork(e.work_type);
    if (e.process) setProc(e.process);
    if (e.position) setPos(e.position);
    else if (!positionsOf(e.work_type).includes(pos)) setPos(positionsOf(e.work_type)[0]);
    if (e.material) setMat(e.material);
    // 사진첩에서 고른 사진은 평가로 못 올림
    if (photo && !fromCam) setPhoto(null);
    if (backPhoto && !backFromCam) setBackPhoto(null);
  }

  const shot: ShotKind = pos.endsWith("F") ? "fillet" : work;
  // 촬영 그림을 누르면 그 종류로 (필렛 = 그 판/배관의 첫 필렛 자세)
  const pickShot = (k: ShotKind) => {
    if (busy || ev) return; // 평가 중에는 평가 조건 그대로
    if (k === "fillet") {
      if (!pos.endsWith("F")) setPos(positionsOf(work).find((p) => p.endsWith("F")) ?? pos);
      return;
    }
    if (k !== work) changeWork(k);
    else if (pos.endsWith("F")) setPos(positionsOf(k)[0]);
  };

  const changeWork = (w: WorkType) => {
    setWork(w);
    setError(null);
    // 그 종류에 없는 자세면 첫 자세로
    if (!positionsOf(w).includes(pos)) setPos(positionsOf(w)[0]);
  };
  // 필렛은 이면이 없고, 배관은 안쪽을 찍기 어려워서 평판 맞대기만
  const canBack = work === "plate" && !pos.endsWith("F");
  // 레이저 비드 높이: 평판 맞대기만 (배관·필렛은 아직 못 잼)
  const laser = laserOn && canBack;
  const back = canBack ? backPhoto : null;
  // 평판 필렛: 레이저 단면으로 각장·목두께·오목·볼록도 잰다
  const plateFillet = work === "plate" && pos.endsWith("F");
  const stages: readonly Stage[] = back ? STAGES_WITH_BACK : plateFillet ? STAGES_FILLET : STAGES;
  /** 다음 단계로: 건너뛴 단계(1초 안에 끝나 못 본 단계)도 같은 시각에 들어간 것으로 적는다. 뒤로는 안 간다 */
  const advance = (to: Stage) => {
    const from = stages.indexOf(stageNow.current);
    const idx = stages.indexOf(to);
    if (idx <= from) return;
    const at = Date.now();
    for (let i = from + 1; i <= idx; i++) enteredAt.current[stages[i]] = at;
    stageNow.current = to;
    setStage(to);
  };
  const odNum = Number(od.replace(",", "."));
  const odOk = work === "plate" || (Number.isFinite(odNum) && odNum >= 10 && odNum <= 2000);

  /** 카메라로 찍기: 처음 한 번은 카메라 설정 안내를 먼저 보여 준다 */
  async function takePhoto(side: "front" | "back" = "front") {
    // 처음 한 번 카메라 설정 안내: 지금은 평판 필렛만 (맞대기는 1배·초광각 비교 시험 뒤에 넓힌다)
    if (plateFillet && !(await cameraGuideSeen())) {
      setCamGuide({ then: side });
      return;
    }
    await choose(true, side);
  }

  async function choose(fromCamera: boolean, side: "front" | "back" = "front") {
    setError(null);
    const perm = fromCamera
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      setError(t("upload_permissionDenied"));
      return;
    }
    // 사진 정보(렌즈)를 같이 읽는다: 초광각으로 찍혔는지 알아보고(모든 사진), 평판 필렛은 카메라 값도 맞춘다
    const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ["images"], quality: 1, exif: true };
    const r = fromCamera ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
    if (r.canceled || !r.assets?.[0]) return;
    const a = r.assets[0];
    const p: Photo = { uri: a.uri, width: a.width, height: a.height, focal35: focal35Of(a.exif as Record<string, unknown> | null), jpeg: isJpeg(a) };
    const issue = checkPhoto(p, plateFillet);
    if (issue) console.warn("[upload] 잘못 찍힌 사진:", side, JSON.stringify(issue), "focal35", p.focal35);
    if (side === "back") {
      setBackIssue(issue);
      setBackPhoto(p);
      setBackFromCam(fromCamera);
      setBackPicking(false);
    } else {
      setFrontIssue(issue);
      setPhoto(p);
      setFromCam(fromCamera);
      setPhotoAt(new Date().toISOString());
    }
    setConfirming(false);
    setSaved(false);
  }

  /** 보냈거나 보관했으면 다음 시편을 바로 찍을 수 있게 비운다 (공정·자세·재질은 그대로) */
  function clearForm() {
    setPhoto(null);
    setBackPhoto(null);
    setFrontIssue(null);
    setBackIssue(null);
    setBackPicking(false);
    if (ev) {
      setEvalId(null);
      setSpecimen("");
    }
    setLastWorkType(work);
    setLastWeld({ process: proc, position: pos, material: mat });
  }

  async function analyze() {
    if (!photo) return;
    if (!odOk) {
      setError(t("pipe_odRequired"));
      return;
    }
    if (ev) {
      if (!specimen.trim()) {
        setError(t("as_up_specimenNeed"));
        return;
      }
      if (ev.back_required && canBack && !back) {
        setError(t("as_err_eval_back_required"));
        return;
      }
      // 평가 사진은 다시 올릴 수 없으니 한 번 더 묻는다
      if (!confirming) {
        setConfirming(true);
        setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 150);
        return;
      }
    }
    setConfirming(false);
    setBusy(true);
    setError(null);
    setSaved(false);
    // 분석 단계 목록이 보이도록 화면 맨 아래로 내린다
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 150);
    // 걸린 시간은 [분석 시작]을 누른 때부터 센다 (사진 줄이기는 '서버 깨우기'에 들어간다)
    const startedAt = Date.now();
    enteredAt.current = { wake: startedAt };
    stageNow.current = "wake";
    setStage("wake");
    setClock(startedAt);
    try {
      // 1) 사진 줄이기: 실패하면 원본 그대로 보낸다
      let send = photo;
      try {
        send = plateFillet ? await fitFillet(photo) : await shrink(photo, SEND_LONG_SIDE);
      } catch (e) {
        console.warn("[upload] 사진 줄이기 실패, 원본으로 보냄:", e);
      }
      let sendBack = back;
      if (back) {
        try {
          sendBack = await shrink(back);
        } catch (e) {
          console.warn("[upload] 이면 사진 줄이기 실패, 원본으로 보냄:", e);
        }
      }
      const info = {
        process: proc,
        position: pos,
        material: mat,
        work_type: work,
        pipe_od_mm: od.replace(",", "."),
        ...(laser ? { block_mm: String(blockMm) } : {}),
        ...(plateFillet && photo.focal35 ? { focal35: String(photo.focal35) } : {}),
        ...(ev ? { eval_id: ev.id, specimen_no: specimen.trim() } : {}),
      };
      const jobId = newJobId();
      // 인터넷이 약해서 못 보내면: 휴대폰에 보관했다가 연결되면 자동으로 (보낼 사진함)
      // 사진을 다 보낸 뒤 끊기면 인터넷보다 서버가 잠깐 멈춘 경우가 많다 (12-21: 두 장 동시 분석으로 서버 재시작)
      let sentAll = false;
      const keep = async (why: "net" | "server" = "net") => {
        try {
          await addToOutbox({ id: jobId, takenAt: photoAt, uri: send.uri, backUri: sendBack?.uri ?? null, info, evalName: ev?.item_name ?? undefined });
        } catch (e) {
          console.warn("[upload] 보낼 사진함 보관 실패:", e);
          return false;
        }
        clearForm();
        setSaved(why);
        setTimeout(() => scrollRef.current?.scrollTo({ y: 0, animated: true }), 150);
        return true;
      };
      // 바로 전에 끊김을 알았으면 기다리지 않고 바로 보관
      if (!isOnline() && (await keep())) return;
      // 2) 서버 깨우기  3) 사진 올리기 → 서버 단계는 1초마다 조회
      setUploadPct(0);
      try {
        await wakeServer();
      } catch (e) {
        if (await keep()) return;
        throw e;
      }
      advance("upload");
      poll.current = setInterval(async () => {
        const { stage: st, ahead } = await getProgressInfo(jobId);
        setWaitAhead(st === "wait" ? (ahead ?? 0) : null);
        if (st && (stages as readonly string[]).includes(st)) advance(st as Stage);
      }, 1000);
      let res;
      try {
        res = await analyzePhoto(send.uri, info, {
          jobId,
          backUri: sendBack?.uri ?? null,
          onUploadProgress: (r) => {
            setUploadPct(Math.round(r * 100));
            if (r >= 1) {
              sentAll = true;
              advance("save_photo");
            }
          },
          onSent: () => {
            sentAll = true;
          },
        });
      } catch (e) {
        if (isConnectionError(e) && (await keep(sentAll ? "server" : "net"))) return;
        throw e;
      }
      clearForm();
      // 결과 화면 맨 위에 "분석 시간 총 N초"로 보인다. 기록에도 남겨서 나중에 다시 열어도 보인다
      const total = Date.now() - startedAt;
      const at = enteredAt.current;
      const upAt = at.upload ?? startedAt;
      await saveTiming(res.id, { wake_ms: upAt - startedAt, upload_ms: Math.max(0, (at.save_photo ?? upAt) - upAt), total_ms: total }).catch(() => null);
      const sec = Math.max(1, Math.round(total / 1000));
      router.push({ pathname: "/result/[id]", params: { id: res.id, sec: String(sec) } });
    } catch (e) {
      const code = e instanceof NetworkError ? e.code : `app: ${(e as Error)?.message ?? String(e)}`;
      console.warn("[upload] 분석 실패:", code);
      const key = e instanceof NetworkError ? (e.detail?.code === "safety_first" ? "sf_err_first" : assessErrorKey(e.detail?.code)) : "error_network";
      setError(key === "error_network" ? `${t("error_network")}\n(${code})` : t(key));
    } finally {
      if (poll.current) clearInterval(poll.current);
      poll.current = null;
      setWaitAhead(null);
      setBusy(false);
    }
  }

  const ready = !!photo && odOk;
  useGuide(`${user?.role ?? "x"}.upload`);
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <Screen scrollRef={scrollRef}>
        {saved ? (
          <Card style={{ ...styles.step, backgroundColor: colors.primaryDim, borderColor: colors.primary }}>
            <View style={styles.stepHead}>
              <Ionicons name="cloud-upload-outline" size={22} color={colors.primaryText} />
              <Text style={[styles.stepTitle, { color: colors.primaryText, flex: 1 }]}>{t(saved === "server" ? "ob_savedServerTitle" : "ob_savedTitle")}</Text>
            </View>
            <Text style={styles.hint}>{t(saved === "server" ? "ob_savedServerBody" : "ob_savedBody")}</Text>
          </Card>
        ) : null}
        <OutboxBanner />
        {safetyGate && !ev ? (
          <Card style={{ ...styles.step, backgroundColor: colors.primaryDim, borderColor: colors.primary }}>
            <View style={styles.stepHead}>
              <Ionicons name="shield-outline" size={22} color={colors.primaryText} />
              <Text style={[styles.stepTitle, { color: colors.primaryText, flex: 1 }]}>{t("sf_err_first")}</Text>
            </View>
            <AppButton label={t("sf_ppeStart")} icon="shirt-outline" onPress={() => router.push("/safety-ppe")} />
          </Card>
        ) : null}
        {/* 평가로 올리기: 지금 열린 실습 평가가 있을 때만 */}
        {evals.length ? (
          <Spot id="upload.eval">
          <Card style={{ ...styles.step, ...styles.evalCard }}>
            <View style={styles.stepHead}>
              <Ionicons name="ribbon-outline" size={22} color={colors.primary} />
              <Text style={styles.stepTitle}>{t("as_up_title")}</Text>
            </View>
            {evals.map((e) => {
              const on = e.id === evalId;
              const left = e.tries_left ?? 0;
              return (
                <Pressable
                  key={e.id}
                  onPress={() => left > 0 && !busy && pickEval(on ? null : e)}
                  disabled={busy || left <= 0}
                  style={[styles.evalRow, on && styles.evalRowOn, left <= 0 && { opacity: 0.5 }]}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on, disabled: left <= 0 }}
                >
                  <Ionicons name={on ? "checkbox" : "square-outline"} size={24} color={on ? colors.primary : colors.faint} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={styles.evalName}>{t("as_up_check", { name: e.item_name ?? "" })}</Text>
                    <Text style={styles.hint}>{evalCondition(t, e)}</Text>
                    <Text style={styles.hint}>
                      {left > 0 ? t("as_up_until", { time: untilTime(e.ends_at), n: left }) : t("as_up_noTries")}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
            {ev ? (
              <View style={styles.backBox}>
                <View style={styles.odRow}>
                  <Text style={styles.odLabel}>{t("as_up_specimen")}</Text>
                  <TextInput
                    style={[styles.odInput, { width: 130 }]}
                    value={specimen}
                    onChangeText={(v) => (setSpecimen(v), setError(null))}
                    placeholder="A-12"
                    placeholderTextColor={colors.faint}
                    accessibilityLabel={t("as_up_specimen")}
                    maxLength={20}
                    autoCapitalize="characters"
                  />
                </View>
                <Text style={styles.hint}>{t("as_up_rules")}</Text>
                {ev.back_required && canBack ? <Text style={[styles.hint, { color: colors.warning }]}>{t("as_up_backNeed")}</Text> : null}
                {ev.note ? <Text style={styles.hint}>{t("as_up_teacherNote", { note: ev.note })}</Text> : null}
              </View>
            ) : (
              <Text style={styles.hint}>{t("as_up_offHint")}</Text>
            )}
          </Card>
          </Spot>
        ) : null}

        {/* ① 사진 */}
        <Card style={styles.step}>
          <StepHead n={1} title={t("upload_step1")} done={!!photo} />
          <Spot id="upload.shot">
            <ShotGuide current={shot} onPick={pickShot} tipKey={plateFillet ? "shot_filletPlateTip" : undefined} warnKeys={plateFillet ? FILLET_WARN_KEYS : undefined} />
          </Spot>
          {plateFillet ? (
            <Pressable onPress={() => setCamGuide({ then: null })} style={styles.camHelp} accessibilityRole="button" hitSlop={6}>
              <Ionicons name="settings-outline" size={18} color={colors.primary} />
              <Text style={styles.camHelpText}>{t("camset_link")}</Text>
            </Pressable>
          ) : null}
          <CameraSetupGuide
            visible={!!camGuide}
            okLabelKey={camGuide?.then ? "camset_okOpen" : "camset_ok"}
            onClose={() => (setCamGuide(null), void markCameraGuideSeen())}
            onOk={() => {
              const then = camGuide?.then ?? null;
              setCamGuide(null);
              void markCameraGuideSeen();
              if (then) setTimeout(() => void choose(true, then), 250);
            }}
          />
          {laser ? (
            <View style={styles.backBox}>
              <View style={styles.stepHead}>
                <Ionicons name="flashlight-outline" size={20} color={colors.primary} />
                <Text style={[styles.backTitle, { flex: 1 }]}>{t("laser_guideTitle")}</Text>
              </View>
              {(["laser_guide1", "laser_guide2", "laser_guide3", "laser_guide4"] as const).map((k) => (
                <Text key={k} style={styles.hint}>
                  • {t(k)}
                </Text>
              ))}
              <View style={styles.odRow}>
                <Text style={styles.odLabel}>{t("laser_block")}</Text>
                {blockEdit != null ? (
                  <>
                    <TextInput
                      style={styles.odInput}
                      value={blockEdit}
                      onChangeText={setBlockEdit}
                      keyboardType="decimal-pad"
                      placeholder="5.8"
                      placeholderTextColor={colors.faint}
                      accessibilityLabel={t("laser_block")}
                      maxLength={5}
                      autoFocus
                      selectTextOnFocus
                    />
                    <Text style={styles.odUnit}>mm</Text>
                    <Pressable onPress={saveBlock} style={styles.blockBtn} accessibilityRole="button" hitSlop={6}>
                      <Text style={styles.blockBtnText}>{t("common_save")}</Text>
                    </Pressable>
                  </>
                ) : (
                  <>
                    <Text style={styles.blockVal}>{blockMm} mm</Text>
                    <Pressable
                      onPress={() => !busy && setBlockEdit(String(blockMm))}
                      disabled={busy}
                      style={styles.blockBtn}
                      accessibilityRole="button"
                      hitSlop={6}
                    >
                      <Text style={styles.blockBtnText}>{t("laser_blockChange")}</Text>
                    </Pressable>
                  </>
                )}
              </View>
              <Text style={styles.hint}>{t("laser_blockHint")}</Text>
            </View>
          ) : null}

          {photo && back ? (
            <View style={styles.pairRow}>
              <View style={styles.pairItem}>
                <Image source={{ uri: photo.uri }} style={styles.pairImage} contentFit="contain" />
                <Text style={styles.pairLabel}>{t("side_front")}</Text>
              </View>
              <View style={styles.pairItem}>
                <Image source={{ uri: back.uri }} style={styles.pairImage} contentFit="contain" />
                <Text style={styles.pairLabel}>{t("side_back")}</Text>
                {!busy ? (
                  <Pressable
                    onPress={() => (setBackPhoto(null), setBackIssue(null))}
                    style={styles.pairRemove}
                    accessibilityRole="button"
                    accessibilityLabel={t("upload_backRemove")}
                    hitSlop={8}
                  >
                    <Ionicons name="close" size={18} color="#fff" />
                  </Pressable>
                ) : null}
              </View>
            </View>
          ) : photo ? (
            <Image source={{ uri: photo.uri }} style={styles.preview} contentFit="contain" />
          ) : null}

          {photo && frontIssue ? (
            <PhotoWarn
              issue={frontIssue}
              disabled={busy}
              onRetake={() => takePhoto("front")}
              onKeep={() => setFrontIssue(null)}
              onHelp={() => setCamGuide({ then: null })}
            />
          ) : null}
          {back && backIssue ? (
            <PhotoWarn
              issue={backIssue}
              disabled={busy}
              onRetake={() => takePhoto("back")}
              onKeep={() => setBackIssue(null)}
              onHelp={() => setCamGuide({ then: null })}
            />
          ) : null}
          {photo && back ? <Text style={styles.hint}>{t("upload_frontChange")}</Text> : null}
          <Spot id="upload.photo" style={{ flexDirection: "row", gap: space.sm }}>
            <View style={{ flex: 1 }}>
              <AppButton label={t("upload_takePhoto")} icon="camera-outline" variant="secondary" disabled={busy} onPress={() => takePhoto()} />
            </View>
            {!ev ? (
              <View style={{ flex: 1 }}>
                <AppButton label={t("upload_pickPhoto")} icon="images-outline" variant="secondary" disabled={busy} onPress={() => choose(false)} />
              </View>
            ) : null}
          </Spot>

          {/* 이면 사진 (선택): 정면 사진을 고른 뒤 + 버튼으로 추가 */}
          {photo && canBack && !back ? (
            backPicking ? (
              <View style={styles.backBox}>
                <Text style={styles.backTitle}>{t("upload_backTitle")}</Text>
                <Text style={styles.hint}>{t("upload_backHint")}</Text>
                <View style={{ flexDirection: "row", gap: space.sm }}>
                  <View style={{ flex: 1 }}>
                    <AppButton label={t("upload_takePhoto")} icon="camera-outline" variant="secondary" disabled={busy} onPress={() => takePhoto("back")} />
                  </View>
                  {!ev ? (
                    <View style={{ flex: 1 }}>
                      <AppButton label={t("upload_pickPhoto")} icon="images-outline" variant="secondary" disabled={busy} onPress={() => choose(false, "back")} />
                    </View>
                  ) : null}
                </View>
                <AppButton label={t("common_cancel")} variant="secondary" disabled={busy} onPress={() => setBackPicking(false)} />
              </View>
            ) : (
              <Pressable onPress={() => setBackPicking(true)} disabled={busy} style={styles.addBack} accessibilityRole="button">
                <Ionicons name="add-circle-outline" size={22} color={colors.primary} />
                <Text style={styles.addBackText}>{t("upload_backAdd")}</Text>
              </Pressable>
            )
          ) : null}
        </Card>

        {/* ② 용접 정보 */}
        <Spot id="upload.info">
        <Card style={styles.step}>
          <StepHead n={2} title={t("upload_infoTitle")} done={odOk} />
          <Label>{t("work_label")}</Label>
          <View style={styles.workRow}>
            {WORK_TYPES.filter((w) => !ev || w === ev.work_type).map((w) => {
              const on = work === w;
              return (
                <Pressable
                  key={w}
                  onPress={() => changeWork(w)}
                  disabled={busy}
                  style={[styles.workBtn, on && styles.workBtnOn]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                >
                  <Ionicons name={w === "pipe" ? "ellipse-outline" : "tablet-landscape-outline"} size={18} color={on ? colors.primaryText : colors.muted} />
                  <Text style={[styles.workText, on && styles.workTextOn]}>{t(`work_${w}`)}</Text>
                </Pressable>
              );
            })}
          </View>
          <Label>{t("upload_process")}</Label>
          <Chips options={PROCESSES.filter((v) => !ev?.process || v === ev.process).map((v) => ({ value: v, label: v }))} value={proc} onChange={setProc} />
          <Label>{t("upload_position")}</Label>
          <Chips options={positionsOf(work).filter((v) => !ev?.position || v === ev.position).map((v) => ({ value: v, label: v }))} value={pos} onChange={setPos} />
          <Label>{t("upload_material")}</Label>
          <Chips options={MATERIALS.filter((v) => !ev?.material || v === ev.material).map((v) => ({ value: v, label: v }))} value={mat} onChange={setMat} />
          {ev ? <Text style={[styles.hint, { color: colors.primaryText }]}>{t("as_up_locked")}</Text> : null}
          {work === "pipe" ? (
            <View style={styles.backBox}>
              <View style={styles.odRow}>
                <Text style={styles.odLabel}>{t("pipe_od")}</Text>
                <TextInput
                  style={[styles.odInput, !odOk && od !== "" && { borderColor: colors.danger }]}
                  value={od}
                  onChangeText={(v) => (setOd(v), setError(null))}
                  keyboardType="decimal-pad"
                  placeholder="114.3"
                  placeholderTextColor={colors.faint}
                  accessibilityLabel={t("pipe_od")}
                  maxLength={6}
                />
                <Text style={styles.odUnit}>mm</Text>
              </View>
              <AppButton label={t("pipe_openTable")} icon="list-outline" variant="secondary" onPress={() => setOdTable(true)} disabled={busy} />
              <Text style={styles.hint}>{t("pipe_odHint")}</Text>
              {pos.endsWith("F") ? <Text style={[styles.hint, { color: colors.warning }]}>{t("pipe_filletTemp")}</Text> : null}
            </View>
          ) : null}
          <Text style={styles.hint}>{t("upload_remember")}</Text>
        </Card>
        </Spot>
        <PipeOdTable
          visible={odTable}
          stainless={mat === "SS"}
          onClose={() => setOdTable(false)}
          onPick={(v) => {
            setOd(String(v));
            setOdTable(false);
            setError(null);
          }}
        />

        {/* ③ 분석 */}
        <Card style={styles.step}>
          <StepHead n={3} title={t("upload_step3")} done={false} />
          {busy ? (
            <View style={styles.busy}>
              <ActivityIndicator color={colors.primary} />
              <View style={{ flex: 1 }}>
                <Body>{t("upload_analyzing")}</Body>
                <Body muted>{t("upload_wakeHint")}</Body>
                <Text style={styles.elapsed}>
                  {usual
                    ? t("upload_elapsedUsual", { n: secSince(enteredAt.current.wake, clock), u: usual.total_s })
                    : t("upload_elapsed", { n: secSince(enteredAt.current.wake, clock) })}
                </Text>
                <View style={styles.stages}>
                  {stages.map((s, i) => {
                    const cur = stages.indexOf(stage);
                    const done = i < cur;
                    const now = i === cur;
                    // 비드 높이(레이저)를 켜고 분석하면 측정 단계에서 높이도 같이 잰다
                    const label = t(s === "measure" && laser ? "stage_measure_h" : `stage_${s}`) + (s === "upload" && now ? ` ${uploadPct}%` : "");
                    // 끝난 단계는 걸린 초로 고정, 지금 단계는 1초, 2초… 올라간다
                    const from = enteredAt.current[s];
                    const to = done ? enteredAt.current[stages[i + 1]] : clock;
                    const ms = from != null && to != null ? Math.max(0, to - from) : null;
                    const time = ms == null || (!done && !now) ? "" : done && ms < 1000 ? t("upload_secUnder1") : t("upload_sec", { n: done ? Math.round(ms / 1000) : Math.floor(ms / 1000) });
                    return (
                      <View key={s} style={styles.stageRow}>
                        <Ionicons
                          name={done ? "checkmark-circle" : now ? "play-circle" : "ellipse-outline"}
                          size={18}
                          color={done ? colors.success : now ? colors.primary : colors.faint}
                        />
                        <Text style={[styles.stage, { color: done ? colors.success : now ? colors.text : colors.faint }]}>{label}</Text>
                        {time ? <Text style={[styles.stageTime, { color: done ? colors.success : colors.primary }]}>{time}</Text> : null}
                      </View>
                    );
                  })}
                </View>
                {waitAhead != null ? (
                  <View style={styles.slow}>
                    <Ionicons name="people-outline" size={16} color={colors.primary} />
                    <Text style={styles.slowText}>{t("upload_queueWait", { n: waitAhead + 1 })}</Text>
                  </View>
                ) : null}
                {isSlow(stage, secSince(enteredAt.current[stage], clock), usual) ? (
                  <View style={styles.slow}>
                    <Ionicons name="time-outline" size={16} color={colors.warning} />
                    <Text style={styles.slowText}>{t(`upload_slow_${stage}`)}</Text>
                  </View>
                ) : null}
              </View>
            </View>
          ) : (
            <Text style={styles.hint}>{t(photo ? (odOk ? "upload_readyHint" : "pipe_odRequired") : "upload_needPhoto")}</Text>
          )}
          {error ? <Text style={styles.error}>{error}</Text> : null}
        </Card>
      </Screen>

      {/* 분석 시작: 화면 아래 고정 (스크롤하지 않아도 보임) */}
      <Spot id="upload.go" style={styles.footer}>
        {confirming && ev && !busy ? (
          <View style={{ gap: space.sm }}>
            <Text style={styles.confirmText}>{t("as_up_confirm", { name: ev.item_name ?? "", n: ev.tries_left ?? 0 })}</Text>
            <View style={{ flexDirection: "row", gap: space.sm }}>
              <View style={{ flex: 1 }}>
                <AppButton label={t("common_cancel")} variant="secondary" onPress={() => setConfirming(false)} />
              </View>
              <View style={{ flex: 1.4 }}>
                <AppButton label={t("as_up_send")} icon="ribbon-outline" onPress={analyze} />
              </View>
            </View>
          </View>
        ) : (
          <AppButton
            label={busy ? t("upload_analyzing") : ev ? t("as_up_analyze") : t("upload_analyze")}
            icon={ev ? "ribbon-outline" : "sparkles-outline"}
            disabled={busy || !photo}
            soft={!busy && !!photo && !ready}
            onPress={analyze}
          />
        )}
      </Spot>
    </View>
  );
}

/** 단계 머리: 번호 동그라미(다 되면 초록 체크) + 제목 */
/** 평소 값이 아직 없을 때 쓰는 기준(초): 이보다 오래 한 단계에 머물면 이유를 알려 준다 */
const SLOW_SEC: Record<Stage, number> = { wake: 6, upload: 12, save_photo: 6, marker: 6, roboflow: 12, measure: 12, back: 20, fillet: 15, save_result: 8 };

/** 지금 단계가 평소보다 오래 걸리나: 평소의 2배 + 3초(평소 값이 없으면 정해 둔 기준)를 넘으면 */
function isSlow(stage: Stage, sec: number, usual: UsualTime | null) {
  const u = usual?.stages[stage];
  return sec > (typeof u === "number" ? Math.max(4, u * 2 + 3) : SLOW_SEC[stage]);
}

/** 시작한 때부터 지금까지 몇 초 (내림) */
function secSince(from: number | undefined, now: number) {
  return from == null ? 0 : Math.max(0, Math.floor((now - from) / 1000));
}

function StepHead({ n, title, done }: { n: number; title: string; done: boolean }) {
  return (
    <View style={styles.stepHead}>
      <View style={[styles.stepNo, done && { backgroundColor: colors.success }]}>
        {done ? <Ionicons name="checkmark" size={16} color="#fff" /> : <Text style={styles.stepNoText}>{n}</Text>}
      </View>
      <Text style={styles.stepTitle}>{title}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  preview: { width: "100%", height: 260, borderRadius: radius.md, backgroundColor: colors.card },
  pairRow: { flexDirection: "row", gap: space.sm },
  pairItem: { flex: 1, gap: 4 },
  pairImage: { width: "100%", height: 200, borderRadius: radius.md, backgroundColor: colors.card },
  pairLabel: { color: colors.text, fontSize: 14, fontWeight: "700", textAlign: "center" },
  pairRemove: {
    position: "absolute",
    top: 6,
    right: 6,
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.6)",
  },
  addBack: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 12,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderStyle: "dashed",
    borderColor: colors.primary,
  },
  addBackText: { color: colors.primaryText, fontSize: 15, fontWeight: "700" },
  backTitle: { color: colors.text, fontSize: 15, fontWeight: "700" },
  error: { color: colors.danger, fontSize: 14, lineHeight: 20 },
  busy: { flexDirection: "row", alignItems: "flex-start", gap: space.md },
  stages: { marginTop: space.sm, gap: 6 },
  stageRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  stage: { fontSize: font.sub },
  stageTime: { fontSize: font.sub, fontWeight: "700", fontVariant: ["tabular-nums"] },
  slow: { flexDirection: "row", gap: 6, marginTop: space.sm, alignItems: "flex-start" },
  slowText: { flex: 1, color: colors.warning, fontSize: font.sub, lineHeight: 20 },
  elapsed: { color: colors.primary, fontSize: font.sub, fontWeight: "800", marginTop: 4 },
  step: { gap: space.md },
  stepHead: { flexDirection: "row", alignItems: "center", gap: space.sm },
  stepNo: { width: 28, height: 28, borderRadius: 14, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  stepNoText: { color: colors.onPrimary, fontWeight: "800", fontSize: font.sub },
  stepTitle: { color: colors.text, fontSize: font.title, fontWeight: "800" },
  backBox: { gap: space.sm, backgroundColor: colors.cardAlt, borderRadius: radius.md, padding: space.md },
  footer: { padding: space.md, paddingBottom: space.md + 18, backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.border },
  hint: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  camHelp: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", paddingVertical: 2 },
  camHelpText: { color: colors.primary, fontSize: 14, fontWeight: "700", textDecorationLine: "underline" },
  workRow: { flexDirection: "row", gap: space.sm },
  workBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 12,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  workBtnOn: { borderColor: colors.primary, backgroundColor: colors.primaryDim },
  workText: { color: colors.muted, fontSize: 16, fontWeight: "700" },
  workTextOn: { color: colors.primaryText },
  odRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  odLabel: { color: colors.text, fontSize: 15, fontWeight: "700", flex: 1 },
  odInput: {
    width: 100,
    color: colors.text,
    fontSize: 18,
    textAlign: "right",
    backgroundColor: colors.cardAlt,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: space.sm,
    paddingVertical: 8,
  },
  odUnit: { color: colors.muted, fontSize: 14 },
  blockVal: { color: colors.text, fontSize: 16, fontWeight: "800" },
  blockBtn: { paddingHorizontal: space.md, paddingVertical: 8, borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.primary },
  blockBtnText: { color: colors.primaryText, fontSize: 14, fontWeight: "800" },
  evalCard: { borderWidth: 1.5, borderColor: colors.primary },
  evalRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.sm,
    padding: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  evalRowOn: { borderColor: colors.primary, backgroundColor: colors.primaryDim },
  evalName: { color: colors.text, fontSize: 16, fontWeight: "800" },
  confirmText: { color: colors.text, fontSize: 14, lineHeight: 20, fontWeight: "700" },
});
