import Ionicons from "@expo/vector-icons/Ionicons";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { router, useFocusEffect } from "expo-router";
import * as Speech from "expo-speech";
import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";

import { Spot } from "@/components/Guide";
import { voiceLang } from "@/components/StudyBuddy";
import { AppButton, Card } from "@/components/ui";
import { getSafetyMe, type PickedFile, type SafetyItem, type SafetyMe, type SafetyRoom } from "@/lib/api";
import { colors, font, radius, space } from "@/theme";

/** 보호구·시설 항목 이름: 기본 항목은 번역(sf_item_<열쇠>), 관리자가 더한 항목은 서버가 준 글자 */
export function itemLabel(t: TFunction, it: SafetyItem | string, lang: string): string {
  const x = typeof it === "string" ? { key: it } : it;
  if (x.label) return x.label[lang] || x.label.ko || x.key;
  return t(`sf_item_${x.key}`);
}

export const hhmm = (iso: string | null | undefined) => {
  if (!iso) return "";
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

/** 웰디가 소리로 읽어 주기 (지금 앱 언어) */
export function readAloud(text: string, lang: string) {
  Speech.stop();
  Speech.speak(text, { language: voiceLang(lang), rate: 0.95 });
}

/** 사진 1장 찍기(또는 고르기) → 긴 변 1600px JPEG */
async function shrinkPhoto(a: ImagePicker.ImagePickerAsset, name: string, k = 0): Promise<PickedFile> {
  const ctx = ImageManipulator.manipulate(a.uri);
  const LONG = 1600;
  if (Math.max(a.width, a.height) > LONG) ctx.resize(a.width >= a.height ? { width: LONG } : { height: LONG });
  const out = await (await ctx.renderAsync()).saveAsync({ compress: 0.85, format: SaveFormat.JPEG });
  return { uri: out.uri, name: `${name}-${Date.now()}-${k}.jpg`, mimeType: "image/jpeg" };
}

export async function pickSafetyPhoto(camera: boolean, name: string): Promise<PickedFile | "denied" | null> {
  const r = await pickSafetyPhotos(camera, name, 1);
  return r === "denied" || r === null ? r : r[0];
}

/** 사진 여러 장: 앨범에서는 한 번에 여러 장 고르기(최대 limit), 카메라는 한 장씩 */
export async function pickSafetyPhotos(camera: boolean, name: string, limit: number): Promise<PickedFile[] | "denied" | null> {
  const perm = camera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) return "denied";
  const multi = !camera && limit > 1;
  const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ["images"], quality: 1, exif: false, allowsMultipleSelection: multi, selectionLimit: multi ? limit : 1 };
  const r = camera ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
  if (r.canceled || !r.assets.length) return null;
  const out: PickedFile[] = [];
  for (const [k, a] of r.assets.slice(0, Math.max(1, limit)).entries()) out.push(await shrinkPhoto(a, name, k));
  return out;
}

/** 실습장 한 곳의 오늘 상태 한 줄: 창문 열기 · 밸브·전원 · 닫기 */
export function RoomLine({ name, r }: { name: string; r: SafetyRoom }) {
  const { t } = useTranslation();
  const step = (on: boolean, label: string, at?: string, by?: string) => (
    <View style={styles.step}>
      <Ionicons name={on ? "checkmark-circle" : "ellipse-outline"} size={18} color={on ? colors.success : colors.faint} />
      <Text style={[styles.stepText, !on && { color: colors.muted }]} numberOfLines={1}>
        {label}
        {on && at ? ` ${hhmm(at)}` : ""}
        {on && by ? ` · ${by}` : ""}
      </Text>
    </View>
  );
  return (
    <View style={styles.room}>
      <Text style={styles.roomName}>{name}</Text>
      {step(!!r.windows, t("sf_kind_windows"), r.windows?.at, r.windows?.by_name)}
      {step(!!r.open, t("sf_kind_open"), r.open?.at, r.open?.by_name)}
      {step(r.closed, t("sf_kind_close"), r.close?.at, r.close?.by_name)}
    </View>
  );
}

/**
 * 교육생 홈 안전 점검 카드: 관리자가 켰을 때만. 오늘 보호구 점검을 안 했으면 [보호구 점검하기] (주황 테두리),
 * 했으면 한 줄. 이번 주 당번이면 할 일도 보여 준다.
 */
export function SafetyHomeCard() {
  const { t } = useTranslation();
  const [d, setD] = useState<SafetyMe | null>(null);
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      getSafetyMe()
        .then((r) => alive && setD(r))
        .catch(() => null);
      return () => {
        alive = false;
      };
    }, []),
  );
  if (!d?.on || !d.student || d.need_sql || !d.course || !d.ppe) return null;
  const dutyTodo = d.duty?.me ? dutyNext(d) : null;
  if (d.ppe.done && !dutyTodo) {
    return (
      <Spot id="home.safety">
        <Card style={styles.doneCard} onPress={() => router.push("/safety")}>
          <Ionicons name="shield-checkmark" size={22} color={colors.success} />
          <Text style={styles.doneText}>
            {t("sf_homeDone")} {hhmm(d.ppe.at)}
          </Text>
          <Ionicons name="chevron-forward" size={16} color={colors.faint} />
        </Card>
      </Spot>
    );
  }
  return (
    <Spot id="home.safety">
      <Card style={styles.card}>
        <View style={styles.row}>
          <Ionicons name="shield-outline" size={24} color={colors.primary} />
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>{t("sf_title")}</Text>
            <Text style={styles.sub}>
              {d.ppe.done ? t("sf_homeDone") + " " + hhmm(d.ppe.at) : d.ppe.missing.length ? t("sf_homeMissing", { n: d.ppe.missing.length }) : t("sf_homeTodo")}
            </Text>
          </View>
        </View>
        {!d.ppe.done ? <AppButton label={t("sf_ppeStart")} icon="shirt-outline" onPress={() => router.push("/safety-ppe")} /> : null}
        {dutyTodo ? (
          <AppButton
            label={t(`sf_dutyDo_${dutyTodo}`)}
            icon="key-outline"
            variant={d.ppe.done ? "primary" : "secondary"}
            onPress={() => router.push({ pathname: "/safety-duty", params: { kind: dutyTodo === "handover" ? "" : dutyTodo } })}
          />
        ) : null}
        <Pressable onPress={() => router.push("/safety")} hitSlop={8}>
          <Text style={styles.more}>{t("sf_homeMore")}</Text>
        </Pressable>
      </Card>
    </Spot>
  );
}

/** 당번이 지금 할 일: 아침 창문 → 밸브·전원 → (실습 끝) 닫기 → 금요일 인수인계 */
export function dutyNext(d: SafetyMe): "windows" | "open" | "close" | "handover" | null {
  const rooms = Object.values(d.rooms ?? {});
  if (!rooms.some((r) => r.windows)) return "windows";
  if (!rooms.some((r) => r.open)) return "open";
  if (rooms.some((r) => r.used && !r.closed)) return "close";
  return null;
}

/** 범례: ○ 함 △ 빠진 보호구 있음 × 안 함 */
export function stateColor(s: "done" | "missing" | "none" | null): [string, string] {
  if (s === "done") return [colors.successDim, colors.success];
  if (s === "missing") return [colors.warningDim, colors.warning];
  return [colors.cardAlt, colors.muted];
}

const styles = StyleSheet.create({
  card: { gap: space.md, borderWidth: 2, borderColor: colors.primary },
  row: { flexDirection: "row", alignItems: "center", gap: space.md },
  title: { color: colors.text, fontSize: font.title, fontWeight: "800" },
  sub: { color: colors.muted, fontSize: font.sub, marginTop: 2 },
  more: { color: colors.primaryText, fontSize: font.sub, textAlign: "center", fontWeight: "700" },
  doneCard: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: space.md, borderRadius: radius.md },
  doneText: { flex: 1, color: colors.text, fontSize: font.body, fontWeight: "600" },
  room: { gap: 4, paddingVertical: space.xs },
  roomName: { color: colors.text, fontSize: font.body, fontWeight: "800" },
  step: { flexDirection: "row", alignItems: "center", gap: 6 },
  stepText: { color: colors.text, fontSize: font.sub, flex: 1 },
});
