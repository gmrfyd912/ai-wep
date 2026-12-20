import Ionicons from "@expo/vector-icons/Ionicons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { AppButton } from "@/components/ui";
import type { PhotoIssue } from "@/lib/photoCheck";
import { colors, radius, space } from "@/theme";

// 카메라 설정 안내를 본 적이 있는지 (처음 한 번만 저절로 뜬다)
const SEEN_KEY = "camera_guide_seen:v1";
export async function cameraGuideSeen(): Promise<boolean> {
  return (await AsyncStorage.getItem(SEEN_KEY).catch(() => null)) === "1";
}
export async function markCameraGuideSeen() {
  await AsyncStorage.setItem(SEEN_KEY, "1").catch(() => null);
}

type IconName = React.ComponentProps<typeof Ionicons>["name"];
const STEPS: { icon: IconName; key: string }[] = [
  { icon: "settings-outline", key: "camset_step1" },
  { icon: "scan-outline", key: "camset_step2" },
  { icon: "crop-outline", key: "camset_step3" },
  { icon: "camera-outline", key: "camset_step4" },
];

/** 카메라 설정 안내 (처음 촬영할 때 한 번, 그 뒤엔 '카메라 설정 방법'을 눌러 다시 보기) */
export function CameraSetupGuide({ visible, onOk, onClose, okLabelKey = "camset_okOpen" }: { visible: boolean; onOk: () => void; onClose: () => void; okLabelKey?: string }) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={[styles.sheet, { paddingBottom: space.lg + insets.bottom }]}>
          <View style={styles.head}>
            <Text style={styles.title}>{t("camset_title")}</Text>
            <Pressable onPress={onClose} hitSlop={10} accessibilityLabel={t("common_close")}>
              <Ionicons name="close" size={22} color={colors.text} />
            </Pressable>
          </View>
          <ScrollView style={{ maxHeight: 460 }} contentContainerStyle={{ gap: space.sm }}>
            <Text style={styles.why}>{t("camset_why")}</Text>
            {STEPS.map((s, i) => (
              <View key={s.key} style={styles.step}>
                <View style={styles.no}>
                  <Text style={styles.noText}>{i + 1}</Text>
                </View>
                <Ionicons name={s.icon} size={28} color={colors.primary} />
                <Text style={styles.stepText}>{t(s.key)}</Text>
              </View>
            ))}
            <Text style={styles.note}>{t("camset_note")}</Text>
          </ScrollView>
          <AppButton label={t(okLabelKey)} icon="checkmark" onPress={onOk} />
        </View>
      </View>
    </Modal>
  );
}

/** 찍은 사진이 초광각이거나 작으면 사진 바로 아래 빨간 안내 + 다시 찍기 */
export function PhotoWarn({ issue, onRetake, onKeep, onHelp, disabled }: { issue: PhotoIssue; onRetake: () => void; onKeep: () => void; onHelp: () => void; disabled?: boolean }) {
  const { t } = useTranslation();
  return (
    <View style={styles.warn} accessibilityRole="alert">
      <View style={styles.warnHead}>
        <Ionicons name="warning-outline" size={20} color={colors.danger} />
        <Text style={styles.warnTitle}>{t("pchk_title")}</Text>
      </View>
      {issue.ultrawide ? <Text style={styles.warnText}>• {t("pchk_ultrawide")}</Text> : null}
      {issue.small ? <Text style={styles.warnText}>• {t("pchk_small", { w: issue.width, h: issue.height })}</Text> : null}
      <Text style={styles.warnNote}>{t("camset_note")}</Text>
      <Pressable onPress={onHelp} hitSlop={6} accessibilityRole="button">
        <Text style={styles.link}>{t("camset_link")}</Text>
      </Pressable>
      <AppButton label={t("pchk_retake")} icon="camera-outline" disabled={disabled} onPress={onRetake} />
      <Pressable onPress={onKeep} disabled={disabled} hitSlop={6} accessibilityRole="button" style={{ alignSelf: "center", paddingVertical: 4 }}>
        <Text style={styles.keep}>{t("pchk_keep")}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "flex-end" },
  sheet: { backgroundColor: colors.card, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: space.lg, gap: space.md },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { color: colors.text, fontSize: 18, fontWeight: "700", flex: 1 },
  why: { color: colors.text, fontSize: 14, lineHeight: 20 },
  step: { flexDirection: "row", alignItems: "center", gap: space.sm, padding: space.sm, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border },
  no: { width: 24, height: 24, borderRadius: 12, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  noText: { color: "#fff", fontWeight: "700", fontSize: 13 },
  stepText: { flex: 1, color: colors.text, fontSize: 15, lineHeight: 21 },
  note: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  warn: { gap: 6, padding: space.sm, borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.danger, backgroundColor: colors.dangerDim },
  warnHead: { flexDirection: "row", alignItems: "center", gap: 6 },
  warnTitle: { color: colors.danger, fontSize: 15, fontWeight: "700", flex: 1 },
  warnText: { color: colors.danger, fontSize: 14, lineHeight: 20, fontWeight: "600" },
  warnNote: { color: colors.danger, fontSize: 12, lineHeight: 17 },
  link: { color: colors.primary, fontSize: 14, fontWeight: "700", textDecorationLine: "underline" },
  keep: { color: colors.muted, fontSize: 13, textDecorationLine: "underline" },
});
