import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text } from "react-native";
import { useTranslation } from "react-i18next";

import { AppButton, Body, Card, SectionTitle } from "@/components/ui";
import { authErrorKey, getCourseBooks, saveCourseBooks, type CourseBooks } from "@/lib/api";
import { colors, space } from "@/theme";

/** 과정 설정의 '이 과정 교재': 여러 권 체크 (고른 순서대로). 아무것도 안 고르면 ★ 기본 교재 */
export function CourseBooksCard({ courseId }: { courseId: string }) {
  const { t } = useTranslation();
  const [data, setData] = useState<CourseBooks | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    getCourseBooks(courseId)
      .then((d) => {
        setData(d);
        setPicked(d.picked);
      })
      .catch((e) => setMsg({ ok: false, text: t(authErrorKey(e).key as "error_network") }));
  }, [courseId, t]);

  const toggle = (id: string) => setPicked((old) => (old.includes(id) ? old.filter((x) => x !== id) : [...old, id]));
  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const d = await saveCourseBooks(courseId, picked);
      setData(d);
      setPicked(d.picked);
      setMsg({ ok: true, text: t("profile_saved") });
    } catch (e) {
      setMsg({ ok: false, text: t(authErrorKey(e).key as "error_network") });
    } finally {
      setBusy(false);
    }
  };
  const changed = data ? picked.join(",") !== data.picked.join(",") : false;
  const def = data?.books.find((b) => b.is_current);

  return (
    <>
      <SectionTitle>{t("cb_title")}</SectionTitle>
      <Body muted>{t("cb_hint")}</Body>
      {!data && !msg ? <ActivityIndicator color={colors.primary} /> : null}
      {data ? (
        <Card style={{ gap: space.xs }}>
          {data.books.length === 0 ? <Text style={styles.small}>{t("cb_noBooks")}</Text> : null}
          {data.books.map((b) => {
            const n = picked.indexOf(b.id);
            const on = n >= 0;
            return (
              <Pressable key={b.id} onPress={() => toggle(b.id)} style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]} accessibilityRole="checkbox" accessibilityState={{ checked: on }}>
                <Ionicons name={on ? "checkbox" : "square-outline"} size={22} color={on ? colors.primary : colors.faint} />
                <Text style={styles.title} numberOfLines={2}>
                  {b.is_current ? "★ " : ""}
                  {b.title}
                </Text>
                {on && picked.length > 1 ? <Text style={styles.small}>{n + 1}</Text> : null}
              </Pressable>
            );
          })}
          <Text style={styles.small}>
            {picked.length === 0 ? t("cb_usingDefault", { title: def?.title ?? "-" }) : t("cb_usingPicked", { n: picked.length })}
          </Text>
          <AppButton label={t("common_save")} onPress={save} disabled={busy || !changed} />
        </Card>
      ) : null}
      {msg ? <Text style={{ color: msg.ok ? colors.success : colors.danger }}>{msg.text}</Text> : null}
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: 6 },
  title: { color: colors.text, fontSize: 15, flex: 1 },
  small: { color: colors.muted, fontSize: 13, lineHeight: 18 },
});
