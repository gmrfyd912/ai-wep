import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { AppButton, Body, Card, Field, Screen } from "@/components/ui";
import { LANGUAGES } from "@/i18n";
import { fillGlossary, getGlossary, NetworkError, saveGlossary, type GlossaryInfo, type GlossaryItem } from "@/lib/api";
import { colors, space } from "@/theme";
import { useRoleGuide } from "@/lib/guide";

const langName = (c: string) => LANGUAGES.find((l) => l.code === c)?.nativeName ?? c;

/**
 * 용접 용어집 (시스템관리자만): 한국어 용접 용어를 언어마다 어떻게 옮길지 정한다.
 * 교실 화면 자막 번역·수업 요약 번역에 쓰이고, 한국어 용어는 받아쓰기가 잘 알아듣게 하는 데도 쓰인다.
 * AI 가 채운 칸은 '확인 전' 표시가 붙고, 칸을 고치거나 [확인했어요]를 누르면 없어진다.
 */
export default function GlossaryScreen() {
  useRoleGuide("glossary");
  const { t } = useTranslation();
  const [info, setInfo] = useState<GlossaryInfo | null>(null);
  const [items, setItems] = useState<GlossaryItem[]>([]);
  const [open, setOpen] = useState<number | null>(null);
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [find, setFind] = useState("");

  const load = (r: GlossaryInfo) => {
    setInfo(r);
    setItems(r.items);
    setDirty(false);
  };
  useEffect(() => {
    getGlossary()
      .then(load)
      .catch(() => setMsg({ ok: false, text: t("error_network") }));
  }, [t]);

  const change = (i: number, next: GlossaryItem) => {
    setItems((cur) => cur.map((it, k) => (k === i ? next : it)));
    setDirty(true);
    setMsg(null);
  };
  const add = () => {
    if (!info || items.length >= info.max) return setMsg({ ok: false, text: t("gl_errMax", { n: info?.max ?? 0 }) });
    setItems((cur) => [{ ko: "", tr: {}, ai: [] }, ...cur]);
    setFind("");
    setOpen(0);
    setDirty(true);
  };
  const remove = (i: number) => {
    setItems((cur) => cur.filter((_, k) => k !== i));
    setOpen(null);
    setDirty(true);
  };
  const save = async () => {
    setMsg(null);
    try {
      load(await saveGlossary(items));
      setOpen(null);
      setMsg({ ok: true, text: t("av_saved") });
    } catch (e) {
      const code = e instanceof NetworkError ? e.detail?.code : undefined;
      setMsg({ ok: false, text: code === "glossary_too_many" ? t("gl_errMax", { n: info?.max ?? 0 }) : t("error_network") });
    }
  };
  const fill = async () => {
    setMsg(null);
    try {
      // 고치던 것이 있으면 먼저 저장하고 채운다 (AI 는 빈 칸만 채운다)
      if (dirty) await saveGlossary(items);
      const r = await fillGlossary();
      load(r);
      setOpen(null);
      setMsg({ ok: true, text: r.filled ? t("gl_filled", { n: r.filled }) : t("gl_filledNone") });
    } catch (e) {
      const code = e instanceof NetworkError ? e.detail?.code : undefined;
      setMsg({ ok: false, text: code === "ai_not_configured" ? t("gl_errNoAi") : code === "glossary_busy" ? t("gl_errBusy") : t("gl_errFill") });
    }
  };

  const langs = info?.langs ?? [];
  const q = find.trim().toLowerCase();
  const waiting = items.reduce((n, it) => n + it.ai.length, 0);
  return (
    <Screen>
      <Body muted>{t("gl_intro")}</Body>
      {!info && !msg ? <ActivityIndicator color={colors.primary} /> : null}
      {info ? (
        <>
          <Card style={styles.card}>
            <Text style={styles.count}>{t("gl_count", { n: items.length, max: info.max })}</Text>
            {waiting ? <Text style={styles.wait}>{t("gl_waiting", { n: waiting })}</Text> : null}
            <AppButton label={t("gl_fill")} icon="sparkles-outline" variant="secondary" onPress={fill} disabled={!info.ai_on} />
            <Text style={styles.hint}>{t("gl_fillHint")}</Text>
            <AppButton label={t("gl_add")} icon="add" variant="secondary" onPress={add} />
          </Card>
          <Field label={t("gl_find")} value={find} onChangeText={setFind} autoCapitalize="none" />
          {items.map((it, i) => {
            if (q && open !== i && !`${it.ko} ${Object.values(it.tr).join(" ")}`.toLowerCase().includes(q)) return null;
            const filled = langs.filter((l) => it.tr[l]).length;
            if (open !== i)
              return (
                <Pressable key={i} style={styles.item} onPress={() => setOpen(i)} accessibilityRole="button">
                  <Text style={styles.ko}>{it.ko || t("gl_newTerm")}</Text>
                  {it.ai.length ? <Text style={styles.badge}>{t("gl_unchecked")}</Text> : null}
                  <Text style={styles.meta}>{`${filled}/${langs.length}`}</Text>
                  <Ionicons name="chevron-down" size={18} color={colors.muted} />
                </Pressable>
              );
            return (
              <Card key={i} style={styles.card}>
                <Field label={t("gl_ko")} value={it.ko} onChangeText={(s) => change(i, { ...it, ko: s })} maxLength={40} />
                {langs.map((l) => (
                  <Field
                    key={l}
                    label={`${langName(l)}${it.ai.includes(l) ? ` · ${t("gl_unchecked")}` : ""}`}
                    value={it.tr[l] ?? ""}
                    onChangeText={(s) => change(i, { ...it, tr: { ...it.tr, [l]: s }, ai: it.ai.filter((x) => x !== l) })}
                    maxLength={60}
                    autoCapitalize="none"
                  />
                ))}
                <View style={styles.row}>
                  {it.ai.length ? (
                    <View style={{ flex: 1 }}>
                      <AppButton label={t("gl_check")} icon="checkmark" variant="secondary" onPress={() => change(i, { ...it, ai: [] })} />
                    </View>
                  ) : null}
                  <View style={{ flex: 1 }}>
                    <AppButton label={t("gl_close")} icon="chevron-up" variant="secondary" onPress={() => setOpen(null)} />
                  </View>
                </View>
                {/* 위험 단추는 따로 떨어뜨려 둔다 */}
                <View style={{ marginTop: space.md }}>
                  <AppButton label={t("gl_delete")} icon="trash-outline" variant="danger" soft onPress={() => remove(i)} />
                </View>
              </Card>
            );
          })}
          <AppButton label={dirty ? t("gl_save") : t("av_save")} icon="save-outline" onPress={save} disabled={!dirty} />
        </>
      ) : null}
      {msg ? <Text style={{ color: msg.ok ? colors.success : colors.danger }}>{msg.text}</Text> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.sm },
  row: { flexDirection: "row", gap: space.sm },
  count: { color: colors.text, fontSize: 15, fontWeight: "700" },
  wait: { color: colors.warning, fontSize: 13 },
  hint: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  item: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 48, paddingHorizontal: space.md, borderRadius: 12, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border },
  ko: { flex: 1, color: colors.text, fontSize: 15, fontWeight: "600" },
  badge: { color: colors.warning, fontSize: 12, fontWeight: "700" },
  meta: { color: colors.muted, fontSize: 13 },
});
