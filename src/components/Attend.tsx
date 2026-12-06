import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";

import { Spot } from "@/components/Guide";
import { AppButton, Card } from "@/components/ui";
import { getAttendMe, type AttendMe, type AttendStatus } from "@/lib/api";
import { colors, font, radius, space } from "@/theme";

/** 출석 상태 → 글자 (출석·지각·결석·조퇴·공결) */
export const attendLabel = (t: TFunction, s: AttendStatus | null | undefined) => (s ? t(`at_s_${s}`) : t("at_s_none"));
/** 출석부 한 칸에 쓰는 기호 (범례와 같이) */
export const ATTEND_MARK: Record<AttendStatus, string> = { present: "○", late: "△", absent: "×", early: "◇", excused: "☆" };
export function attendColor(s: AttendStatus | null | undefined): [string, string] {
  if (s === "present") return [colors.successDim, colors.success];
  if (s === "late" || s === "early") return [colors.warningDim, colors.warning];
  if (s === "absent") return [colors.dangerDim, colors.danger];
  if (s === "excused") return ["#E8F0FE", "#2F6FDB"];
  return [colors.cardAlt, colors.muted];
}

export function AttendPill({ s }: { s: AttendStatus | null | undefined }) {
  const { t } = useTranslation();
  const [bg, fg] = attendColor(s);
  return (
    <View style={[styles.pill, { backgroundColor: bg }]}>
      <Text style={[styles.pillText, { color: fg }]}>{attendLabel(t, s)}</Text>
    </View>
  );
}

/** 범례 한 줄: ○ 출석 △ 지각 × 결석 ◇ 조퇴 ☆ 공결 */
export function AttendLegend() {
  const { t } = useTranslation();
  return (
    <Text style={styles.legend}>
      {(Object.keys(ATTEND_MARK) as AttendStatus[]).map((k) => `${ATTEND_MARK[k]} ${t(`at_s_${k}`)}`).join("   ")}
    </Text>
  );
}

export const hhmm = (iso: string | null | undefined) => {
  if (!iso) return "";
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

/**
 * 교육생 홈 맨 위 출석 카드: 선생님이 출석을 받는 중이면 [출석하기], 했으면 오늘 결과 한 줄.
 * 관리자가 끄면 아무것도 안 보인다. 홈에 있는 동안 20초마다 다시 확인한다.
 */
export function AttendHomeCard() {
  const { t } = useTranslation();
  const [d, setD] = useState<AttendMe | null>(null);
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      const load = () =>
        getAttendMe()
          .then((r) => alive && setD(r))
          .catch(() => null);
      load();
      const id = setInterval(load, 20000);
      return () => {
        alive = false;
        clearInterval(id);
      };
    }, []),
  );
  if (!d?.on || d.need_sql) return null;
  const open = d.open && !d.open.mine ? d.open : null;
  const today = d.today?.[d.today.length - 1];
  if (open) {
    const late = Date.now() > new Date(open.late_at).getTime();
    return (
      <Spot id="home.attend">
      <Card style={styles.card}>
        <View style={styles.row}>
          <Ionicons name="hand-right-outline" size={24} color={colors.primary} />
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>{t("at_homeOpen")}</Text>
            <Text style={styles.sub}>{late ? t("at_homeLateSoon", { time: hhmm(open.closes_at) }) : t("at_homeUntil", { time: hhmm(open.late_at) })}</Text>
          </View>
        </View>
        <AppButton label={t("at_checkBtn")} icon="keypad-outline" onPress={() => router.push("/attend")} />
        {d.reward?.on && d.reward.steel > 0 ? <Text style={styles.reward}>{t("at_rewardHint", { name: t("gm_title"), n: d.reward.steel })}</Text> : null}
      </Card>
      </Spot>
    );
  }
  if (!today) return null;
  return (
    <Spot id="home.attend">
    <Card style={styles.doneCard} onPress={() => router.push("/my-attendance")}>
      <Ionicons name={today.status === "absent" ? "close-circle" : "checkmark-circle"} size={22} color={attendColor(today.status)[1]} />
      <Text style={styles.doneText}>
        {t("at_homeToday")} · {attendLabel(t, today.status)}
        {today.checked_at ? ` ${hhmm(today.checked_at)}` : ""}
      </Text>
      <Ionicons name="chevron-forward" size={16} color={colors.faint} />
    </Card>
    </Spot>
  );
}

const styles = StyleSheet.create({
  pill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3, alignSelf: "flex-start" },
  pillText: { fontSize: font.min, fontWeight: "700" },
  legend: { color: colors.muted, fontSize: font.min, lineHeight: 20 },
  card: { gap: space.md, borderWidth: 2, borderColor: colors.primary },
  row: { flexDirection: "row", alignItems: "center", gap: space.md },
  title: { color: colors.text, fontSize: font.title, fontWeight: "800" },
  sub: { color: colors.muted, fontSize: font.sub, marginTop: 2 },
  reward: { color: colors.muted, fontSize: font.min, textAlign: "center" },
  doneCard: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: space.md, borderRadius: radius.md },
  doneText: { flex: 1, color: colors.text, fontSize: font.body, fontWeight: "600" },
});
