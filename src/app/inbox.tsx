import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { lessonDate } from "@/app/lesson";
import { goInbox, INBOX_ICON, inboxText } from "@/components/InboxCard";
import { Spot } from "@/components/Guide";
import { AppButton, Card, ErrorRetry, LoadingView, Screen } from "@/components/ui";
import { getInbox, seenInbox, seenInboxSome, type InboxItem } from "@/lib/api";
import { useRoleGuide } from "@/lib/guide";
import { useSession } from "@/state/session";
import { colors, font, radius, space } from "@/theme";

/** 확인할 일 목록: 네모 칸으로 골라서(또는 모두 골라서) 확인함으로 하거나, 한 줄을 눌러 그 화면으로 바로 간다 */
export default function InboxScreen() {
  const { t, i18n } = useTranslation();
  const { user } = useSession();
  const [items, setItems] = useState<InboxItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(null);
  const [seenHere, setSeenHere] = useState<Set<string>>(new Set()); // 이 화면에서 펼쳐 본 것 (다음에 열면 없어진다)

  const load = useCallback(() => {
    setFailed(false);
    getInbox()
      .then((r) => {
        setItems(r.items);
        setPicked(new Set());
        setSeenHere(new Set());
        setOpenId(null);
      })
      .catch(() => setFailed(true));
  }, []);
  useFocusEffect(load);
  useRoleGuide("inbox", !!items?.length);

  if (failed) return <Screen><ErrorRetry onRetry={load} /></Screen>;
  if (!items) return <Screen><LoadingView /></Screen>;

  const all = items.length > 0 && picked.size === items.length;
  const toggle = (id: string) =>
    setPicked((v) => {
      const n = new Set(v);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const drop = (ids: string[]) => {
    setItems((v) => (v ?? []).filter((x) => !ids.includes(x.id)));
    setPicked((v) => new Set([...v].filter((x) => !ids.includes(x))));
  };
  const confirm = async () => {
    const ids = [...picked];
    try {
      await seenInboxSome(ids);
      drop(ids);
    } catch {
      setFailed(true);
    }
  };
  const press = (it: InboxItem) => {
    // 갈 화면이 따로 없는 것(돌발 OX 결과, 교사의 가입 신청)은 이 자리에서 펼쳐 보여 준다
    const inline = it.kind === "ox_result" || (it.kind === "signup" && user?.role !== "admin");
    seenInbox(it.id).catch(() => null);
    if (inline) {
      setOpenId(openId === it.id ? null : it.id);
      setSeenHere((v) => new Set(v).add(it.id));
      return;
    }
    drop([it.id]);
    goInbox(it, user?.role);
  };

  if (!items.length)
    return (
      <Screen>
        <Card style={{ alignItems: "center", gap: space.sm }}>
          <Ionicons name="checkmark-circle-outline" size={40} color={colors.success} />
          <Text style={styles.empty}>{t("ib_empty")}</Text>
        </Card>
      </Screen>
    );

  return (
    <Screen
      footer={
        <AppButton label={picked.size ? t("ib_confirmPicked", { n: picked.size }) : t("ib_confirmNone")} icon="checkmark-done-outline" disabled={!picked.size} onPress={confirm} />
      }
    >
      <Text style={styles.guide}>{t("ib_guide")}</Text>
      <Spot id="inbox.all">
      <Pressable onPress={() => setPicked(all ? new Set() : new Set(items.map((x) => x.id)))} style={styles.allRow} accessibilityRole="checkbox" accessibilityState={{ checked: all }}>
        <Ionicons name={all ? "checkbox" : "square-outline"} size={28} color={all ? colors.primary : colors.muted} />
        <Text style={styles.allText}>{t("ib_pickAll", { n: items.length })}</Text>
      </Pressable>
      </Spot>
      {items.map((it) => {
        const on = picked.has(it.id);
        const lang = i18n.language;
        return (
          <Card key={it.id} style={{ ...styles.card, opacity: seenHere.has(it.id) ? 0.75 : 1 }}>
            <View style={styles.row}>
              <Pressable onPress={() => toggle(it.id)} hitSlop={10} style={styles.check} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={t("ib_pickOne")}>
                <Ionicons name={on ? "checkbox" : "square-outline"} size={28} color={on ? colors.primary : colors.muted} />
              </Pressable>
              <Pressable onPress={() => press(it)} style={({ pressed }) => [styles.body, pressed && { opacity: 0.6 }]} accessibilityRole="button">
                <View style={styles.tile}>
                  <Ionicons name={INBOX_ICON[it.kind] ?? "notifications-outline"} size={20} color={colors.primary} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.text}>{inboxText(t, it, lang)}</Text>
                  {it.created_at ? <Text style={styles.time}>{lessonDate(it.created_at, lang)}</Text> : null}
                </View>
                <Ionicons name={openId === it.id ? "chevron-up" : it.kind === "ox_result" || (it.kind === "signup" && user?.role !== "admin") ? "chevron-down" : "chevron-forward"} size={18} color={colors.faint} />
              </Pressable>
            </View>
            {openId === it.id && it.kind === "ox_result"
              ? (it.data.qs ?? []).map((q, i) => {
                  const tr = lang !== "ko" ? q.tr?.[lang] : undefined;
                  const mine = it.data.mine?.[i];
                  const ok = mine != null && mine === q.answer;
                  const ox = (v: number) => (v === 0 ? "O" : "X");
                  return (
                    <View key={i} style={styles.detail}>
                      <Text style={styles.q}>{`${i + 1}. ${tr?.question || q.question}`}</Text>
                      <Text style={styles.line}>{t("ib_oxAnswer", { v: ox(q.answer) })}</Text>
                      <Text style={[styles.line, { color: mine == null ? colors.muted : ok ? colors.success : colors.danger, fontWeight: "700" }]}>
                        {mine == null ? t("ib_oxNoAnswer") : ok ? t("ib_oxMineRight", { v: ox(mine) }) : t("ib_oxMineWrong", { v: ox(mine) })}
                      </Text>
                      {tr?.explanation || q.explanation ? <Text style={styles.line}>{tr?.explanation || q.explanation}</Text> : null}
                    </View>
                  );
                })
              : null}
            {openId === it.id && it.kind === "signup" ? (
              <View style={styles.detail}>
                <Text style={styles.line}>{t("ib_signupTeacher")}</Text>
              </View>
            ) : null}
          </Card>
        );
      })}
    </Screen>
  );
}

const styles = StyleSheet.create({
  guide: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  allRow: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 48, paddingHorizontal: space.sm },
  allText: { color: colors.text, fontSize: font.body, fontWeight: "700" },
  card: { gap: space.sm, paddingVertical: space.sm },
  row: { flexDirection: "row", alignItems: "center", gap: space.sm },
  check: { minWidth: 40, minHeight: 48, alignItems: "center", justifyContent: "center" },
  body: { flex: 1, flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 52 },
  tile: { width: 38, height: 38, borderRadius: radius.md, backgroundColor: colors.primaryDim, alignItems: "center", justifyContent: "center" },
  text: { color: colors.text, fontSize: 15, lineHeight: 21, fontWeight: "600" },
  time: { color: colors.faint, fontSize: 12, marginTop: 2 },
  detail: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: space.sm, gap: 4 },
  q: { color: colors.text, fontSize: 16, lineHeight: 23, fontWeight: "700" },
  line: { color: colors.text, fontSize: 15, lineHeight: 22 },
  empty: { color: colors.text, fontSize: font.body, fontWeight: "700", textAlign: "center" },
});
