import Ionicons from "@expo/vector-icons/Ionicons";
import { useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";

import { Avatar } from "@/components/Avatar";
import { AttendPill, hhmm } from "@/components/Attend";
import { AppButton, Card, Chips, DangerZone, ErrorRetry, LoadingView, Screen, SectionTitle } from "@/components/ui";
import {
  ATTEND_STATUSES,
  attendErrorKey,
  closeAttend,
  editAttendMark,
  getAttendSession,
  NetworkError,
  startAttend,
  type AttendRosterRow,
  type AttendSessionView,
  type AttendStatus,
} from "@/lib/api";
import { useRoleGuide } from "@/lib/guide";
import { colors, font, radius, space } from "@/theme";

/**
 * 교사 출석 받기: course 로 오면 출석을 열고(이미 열려 있으면 그것), session 으로 오면 그 출석(지난 날 고치기).
 * 받는 동안 큰 번호 4자리(30초마다 바뀜)와 명단이 3초마다 새로 보인다. 명단을 누르면 상태·사유를 고친다.
 */
export default function AttendTake() {
  const { t } = useTranslation();
  const params = useLocalSearchParams<{ course?: string; session?: string }>();
  const [sid, setSid] = useState(typeof params.session === "string" ? params.session : "");
  const [d, setD] = useState<AttendSessionView | null>(null);
  const [err, setErr] = useState("");
  const [left, setLeft] = useState(0);
  const [edit, setEdit] = useState<string | null>(null);
  const [holiday, setHoliday] = useState("");   // 공지·일정 게시판에서 오늘을 휴일·휴강으로 정함 → 한 번 묻는다
  useRoleGuide("attendTake", !!d);

  // course 로 왔으면 출석 열기
  useEffect(() => {
    if (sid || typeof params.course !== "string") return;
    startAttend(params.course)
      .then((s) => setSid(s.id))
      .catch((e) => {
        if (e instanceof NetworkError && e.detail?.code === "holiday") setHoliday(String((e.detail as { name?: string }).name ?? ""));
        else setErr(t(attendErrorKey(e).key as "error_network"));
      });
  }, [params.course, sid, t]);

  const load = useCallback(() => {
    if (!sid) return;
    getAttendSession(sid)
      .then((v) => {
        setD(v);
        setLeft(v.left ?? 0);
        setErr("");
      })
      .catch((e) => setErr(t(attendErrorKey(e).key as "error_network")));
  }, [sid, t]);

  // 받는 중이면 3초마다 새로 (번호·명단), 끝났으면 한 번만
  const open = !!d?.open;
  useEffect(() => {
    load();
    if (!open) return;
    const id = setInterval(load, 3000);
    return () => clearInterval(id);
  }, [load, open]);

  // 남은 초를 1초마다 줄여 보여 준다 (0이 되면 바로 새 번호를 받는다)
  const lastLoad = useRef(load);
  lastLoad.current = load;
  useEffect(() => {
    if (!open) return;
    const id = setInterval(() => {
      setLeft((x) => {
        if (x <= 1) {
          lastLoad.current();
          return 30;
        }
        return x - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [open]);

  if (holiday && !sid && typeof params.course === "string") {
    const cid = params.course;
    return (
      <Screen>
        <Card style={{ gap: space.md }}>
          <Ionicons name="sunny-outline" size={32} color={colors.warning} />
          <Text style={styles.holiday}>{t("nb_attendHoliday", { name: holiday })}</Text>
          <AppButton
            label={t("nb_attendAnyway")}
            icon="hand-right-outline"
            onPress={() =>
              startAttend(cid, true).then(
                (s) => setSid(s.id),
                (e) => setErr(t(attendErrorKey(e).key as "error_network")),
              )
            }
          />
          {err ? <Text style={{ color: colors.danger }}>{err}</Text> : null}
        </Card>
      </Screen>
    );
  }
  if (err && !d) return <ErrorRetry text={err} onRetry={load} />;
  if (!d) return <LoadingView />;

  const c = d.counts;
  const day = d.day.replace(/-/g, ".");
  return (
    <Screen>
      {d.open ? (
        <Card style={styles.codeCard}>
          <Text style={styles.course}>{d.course}</Text>
          <Text style={styles.codeLabel}>{t("at_codeLabel")}</Text>
          <Text style={styles.code} accessibilityLabel={d.code?.split("").join(" ")}>
            {d.code}
          </Text>
          <View style={styles.bar}>
            <View style={[styles.barFill, { width: `${(left / 30) * 100}%` }]} />
          </View>
          <Text style={styles.codeSub}>{t("at_codeChange", { n: left })}</Text>
          <Text style={styles.codeSub}>{t("at_lateClose", { late: hhmm(d.late_at), close: hhmm(d.closes_at) })}</Text>
        </Card>
      ) : (
        <Card style={styles.closedCard}>
          <Ionicons name="lock-closed-outline" size={20} color={colors.muted} />
          <Text style={styles.closedText}>{t("at_closed", { course: d.course, day, time: hhmm(d.started_at) })}</Text>
        </Card>
      )}
      {d.open ? <Text style={styles.hint}>{t("at_screenHint")}</Text> : null}

      <View style={styles.counts}>
        <Count n={c.present} label={t("at_s_present")} color={colors.success} />
        <Count n={c.late} label={t("at_s_late")} color={colors.warning} />
        {d.open ? <Count n={c.none ?? 0} label={t("at_s_none")} color={colors.muted} /> : <Count n={c.absent} label={t("at_s_absent")} color={colors.danger} />}
        <Count n={c.early + c.excused} label={`${t("at_s_early")}·${t("at_s_excused")}`} color="#2F6FDB" />
      </View>

      <SectionTitle>{t("at_roster")}</SectionTitle>
      {d.can_edit ? <Text style={styles.hint}>{t("at_rosterHint")}</Text> : null}
      <Card style={styles.list}>
        {d.students.map((s, i) => (
          <View key={s.id} style={i > 0 && styles.lineTop}>
            <Pressable
              onPress={() => d.can_edit && setEdit(edit === s.id ? null : s.id)}
              style={({ pressed }) => [styles.line, pressed && d.can_edit && { opacity: 0.6 }]}
              accessibilityRole={d.can_edit ? "button" : undefined}
            >
              <Avatar url={s.avatar_url} cacheKey={s.avatar_key} name={s.name} size={32} />
              <View style={{ flex: 1 }}>
                <Text style={styles.name} numberOfLines={1}>{s.name}</Text>
                <Text style={styles.meta} numberOfLines={1}>
                  {[s.checked_at ? hhmm(s.checked_at) : "", s.method === "voice" ? t("at_byVoice") : s.edited ? t("at_byTeacher") : "", s.note]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
              </View>
              <AttendPill s={s.status} />
            </Pressable>
            {edit === s.id ? <EditRow sid={d.id} s={s} onDone={() => (setEdit(null), load())} /> : null}
          </View>
        ))}
      </Card>

      {!d.open && d.can_edit && d.day === today() ? (
        <AppButton
          label={t("at_again")}
          icon="refresh-outline"
          variant="secondary"
          onPress={() => startAttend(d.course_id).then((s) => setSid(s.id), () => null)}
        />
      ) : null}
      {d.open && d.can_edit ? (
        <DangerZone>
          <Text style={styles.hint}>{t("at_closeHint")}</Text>
          <AppButton label={t("at_closeNow")} icon="stop-circle-outline" variant="danger" onPress={() => closeAttend(d.id).then(load, () => null)} />
        </DangerZone>
      ) : null}
    </Screen>
  );
}

/** 한국 날짜 (서버의 day 와 같은 기준) */
function today() {
  const d = new Date(Date.now() + 9 * 3600 * 1000);
  return d.toISOString().slice(0, 10);
}

function Count({ n, label, color }: { n: number; label: string; color: string }) {
  return (
    <View style={styles.countBox}>
      <Text style={[styles.countNum, { color }]}>{n}</Text>
      <Text style={styles.countLabel} numberOfLines={1}>{label}</Text>
    </View>
  );
}

/** 명단 한 줄 고치기: 상태 5가지 + 사유 */
function EditRow({ sid, s, onDone }: { sid: string; s: AttendRosterRow; onDone: () => void }) {
  const { t } = useTranslation();
  const [st, setSt] = useState<AttendStatus>(s.status ?? "present");
  const [note, setNote] = useState(s.note);
  const [err, setErr] = useState("");
  const save = async () => {
    setErr("");
    try {
      await editAttendMark(sid, s.id, st, note);
      onDone();
    } catch (e) {
      setErr(t(attendErrorKey(e).key as "error_network"));
    }
  };
  return (
    <View style={styles.edit}>
      <Chips options={ATTEND_STATUSES.map((k) => ({ value: k, label: t(`at_s_${k}`) }))} value={st} onChange={setSt} />
      <TextInput value={note} onChangeText={setNote} placeholder={t("at_notePh")} placeholderTextColor={colors.faint} style={styles.note} maxLength={200} />
      {err ? <Text style={{ color: colors.danger }}>{err}</Text> : null}
      <AppButton label={t("at_save")} icon="checkmark-outline" variant="secondary" onPress={save} />
    </View>
  );
}

const styles = StyleSheet.create({
  holiday: { color: colors.text, fontSize: font.body, fontWeight: "700", lineHeight: 22 },
  codeCard: { alignItems: "center", gap: space.xs, backgroundColor: colors.header, paddingVertical: space.xl },
  course: { color: "#C9D2E6", fontSize: font.sub },
  codeLabel: { color: colors.headerText, fontSize: font.body, fontWeight: "700" },
  code: { color: colors.headerText, fontSize: 88, fontWeight: "900", letterSpacing: 18, fontVariant: ["tabular-nums"] },
  bar: { width: "80%", height: 8, borderRadius: 4, backgroundColor: "#33416A", overflow: "hidden" },
  barFill: { height: "100%", backgroundColor: colors.primary },
  codeSub: { color: "#C9D2E6", fontSize: font.sub },
  closedCard: { flexDirection: "row", alignItems: "center", gap: space.sm },
  closedText: { flex: 1, color: colors.text, fontSize: font.body },
  hint: { color: colors.muted, fontSize: font.min, lineHeight: 19 },
  counts: { flexDirection: "row", gap: space.sm },
  countBox: { flex: 1, backgroundColor: colors.card, borderRadius: radius.md, paddingVertical: space.md, alignItems: "center", borderWidth: 1, borderColor: colors.border },
  countNum: { fontSize: font.hero, fontWeight: "800" },
  countLabel: { color: colors.muted, fontSize: font.min },
  list: { paddingVertical: 0 },
  line: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: space.sm },
  lineTop: { borderTopWidth: 1, borderTopColor: colors.border },
  name: { color: colors.text, fontSize: font.body, fontWeight: "600" },
  meta: { color: colors.muted, fontSize: font.min },
  edit: { gap: space.sm, paddingBottom: space.md },
  note: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, padding: space.sm, color: colors.text, fontSize: font.body },
});
