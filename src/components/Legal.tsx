import Ionicons from "@expo/vector-icons/Ionicons";
import * as Speech from "expo-speech";
import { useEffect, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { voiceLang } from "@/components/StudyBuddy";
import { CONSENT_VERSION, type ConsentForm } from "@/lib/api";
import { legalDoc, type LegalSection } from "@/legal";
import { colors, font, radius, space } from "@/theme";

/** 방침·약관 본문 (표는 휴대폰에서 줄마다 카드로) */
export function LegalBody({ sections }: { sections: LegalSection[] }) {
  return (
    <View style={{ gap: space.md }}>
      {sections.map((s, i) => (
        <View key={i} style={{ gap: 6 }}>
          {s.h ? <Text style={styles.h}>{s.h}</Text> : null}
          {s.rows
            ? s.rows.slice(1).map((r, j) => (
                <View key={j} style={styles.rowCard}>
                  <Text style={styles.rowHead}>{r[1]}</Text>
                  {r.map((cell, k) =>
                    k === 1 ? null : (
                      <Text key={k} style={styles.cell}>
                        <Text style={styles.cellLabel}>{s.rows![0][k]} · </Text>
                        {cell}
                      </Text>
                    ),
                  )}
                </View>
              ))
            : null}
          {(s.p ?? []).map((p, j) => (
            <Text key={j} style={styles.p}>
              {p}
            </Text>
          ))}
        </View>
      ))}
    </View>
  );
}

/** 방침 또는 약관 전체를 띄우는 창 */
export function LegalModal({ which, onClose }: { which: "privacy" | "terms" | null; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const doc = legalDoc(i18n.language);
  return (
    <Modal visible={!!which} animationType="slide" onRequestClose={onClose}>
      <View style={styles.modal}>
        <View style={styles.modalHead}>
          <Text style={styles.modalTitle}>{which === "terms" ? doc.termsTitle : doc.privacyTitle}</Text>
          <Pressable onPress={onClose} hitSlop={12} accessibilityRole="button" accessibilityLabel={t("common_close")}>
            <Ionicons name="close" size={26} color={colors.text} />
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={{ padding: space.lg, gap: space.md, paddingBottom: 60 }}>
          <Text style={styles.small}>{doc.effective}</Text>
          {doc.note ? <Text style={styles.small}>{doc.note}</Text> : null}
          {which ? <LegalBody sections={which === "terms" ? doc.terms : doc.privacy} /> : null}
        </ScrollView>
      </View>
    </Modal>
  );
}

type Key = "age14" | "terms" | "privacy" | "ai_training";
const REQUIRED: Key[] = ["age14", "terms", "privacy"];

/** 동의 체크 4개 (필수 3 + 선택 1) + 모두 동의 + 자세히 보기 + 소리로 듣기. 가입 화면과 동의 화면이 같이 쓴다 */
export function ConsentChecks({ onChange }: { onChange: (form: ConsentForm | null) => void }) {
  const { t, i18n } = useTranslation();
  const [v, setV] = useState<Record<Key, boolean>>({ age14: false, terms: false, privacy: false, ai_training: false });
  const [open, setOpen] = useState<"privacy" | "terms" | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const all = REQUIRED.every((k) => v[k]) && v.ai_training;

  useEffect(() => {
    const ok = REQUIRED.every((k) => v[k]);
    onChange(ok ? { version: CONSENT_VERSION, ...v, lang: i18n.language } : null);
  }, [v, i18n.language, onChange]);
  useEffect(() => () => void Speech.stop(), []);

  const items: { key: Key; label: string; detail?: "privacy" | "terms" }[] = [
    { key: "age14", label: t("cs_age14") },
    { key: "terms", label: t("cs_terms"), detail: "terms" },
    { key: "privacy", label: t("cs_privacy"), detail: "privacy" },
    { key: "ai_training", label: t("cs_ai"), detail: "privacy" },
  ];
  const listen = () => {
    if (speaking) {
      Speech.stop();
      setSpeaking(false);
      return;
    }
    const words = [t("cs_intro"), ...items.map((x) => x.label), t("cs_optionalNote")].join(". ");
    setSpeaking(true);
    Speech.speak(words, { language: voiceLang(i18n.language), rate: 1.0, onDone: () => setSpeaking(false), onStopped: () => setSpeaking(false) });
  };

  return (
    <View style={{ gap: space.sm }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
        <Text style={[styles.p, { flex: 1 }]}>{t("cs_intro")}</Text>
        <Pressable onPress={listen} style={styles.listen} accessibilityRole="button" accessibilityLabel={t("cs_listen")}>
          <Ionicons name={speaking ? "stop-circle-outline" : "volume-high-outline"} size={18} color={colors.primary} />
          <Text style={styles.listenText}>{speaking ? t("cs_stop") : t("cs_listen")}</Text>
        </Pressable>
      </View>
      <Pressable
        style={[styles.check, styles.allBox]}
        onPress={() => setV({ age14: !all, terms: !all, privacy: !all, ai_training: !all })}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: all }}
      >
        <Ionicons name={all ? "checkbox" : "square-outline"} size={26} color={all ? colors.primary : colors.faint} />
        <Text style={[styles.label, { fontWeight: "800" }]}>{t("cs_all")}</Text>
      </Pressable>
      {items.map((it) => (
        <View key={it.key} style={styles.check}>
          <Pressable
            style={{ flexDirection: "row", gap: space.sm, flex: 1, alignItems: "flex-start" }}
            onPress={() => setV((o) => ({ ...o, [it.key]: !o[it.key] }))}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: v[it.key] }}
          >
            <Ionicons name={v[it.key] ? "checkbox" : "square-outline"} size={24} color={v[it.key] ? colors.primary : colors.faint} />
            <Text style={styles.label}>
              <Text style={{ color: REQUIRED.includes(it.key) ? colors.danger : colors.muted, fontWeight: "800" }}>
                {REQUIRED.includes(it.key) ? t("cs_required") : t("cs_optional")}{" "}
              </Text>
              {it.label}
            </Text>
          </Pressable>
          {it.detail ? (
            <Pressable onPress={() => setOpen(it.detail!)} hitSlop={8} accessibilityRole="button">
              <Text style={styles.more}>{t("cs_view")}</Text>
            </Pressable>
          ) : null}
        </View>
      ))}
      <Text style={styles.small}>{t("cs_optionalNote")}</Text>
      <LegalModal which={open} onClose={() => setOpen(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  h: { color: colors.text, fontSize: font.body + 1, fontWeight: "800", marginTop: 4 },
  p: { color: colors.text, fontSize: font.body, lineHeight: 23 },
  small: { color: colors.muted, fontSize: 13, lineHeight: 19 },
  rowCard: { backgroundColor: colors.cardAlt, borderRadius: radius.md, padding: space.sm, gap: 3 },
  rowHead: { color: colors.text, fontSize: font.body, fontWeight: "800" },
  cell: { color: colors.text, fontSize: 14, lineHeight: 20 },
  cellLabel: { color: colors.muted, fontWeight: "700" },
  modal: { flex: 1, backgroundColor: colors.bg },
  modalHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: space.lg,
    paddingTop: 48,
    paddingBottom: space.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.card,
  },
  modalTitle: { color: colors.text, fontSize: 20, fontWeight: "800", flex: 1 },
  check: { flexDirection: "row", alignItems: "flex-start", gap: space.sm, paddingVertical: 8 },
  allBox: { backgroundColor: colors.primaryDim, borderRadius: radius.md, paddingHorizontal: space.sm, alignItems: "center" },
  label: { color: colors.text, fontSize: font.body, lineHeight: 22, flex: 1 },
  more: { color: colors.primaryText, fontSize: 14, fontWeight: "800", textDecorationLine: "underline", paddingTop: 2 },
  listen: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10, paddingVertical: 8, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border },
  listenText: { color: colors.primaryText, fontSize: 13, fontWeight: "800" },
});
