import Ionicons from "@expo/vector-icons/Ionicons";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Image, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";

import { pickSafetyPhoto } from "@/components/Safety";
import { AppButton, Body, Card, Chips, Screen, SectionTitle } from "@/components/ui";
import { getSafetyMe, safetyErrorKey, sendSafetyReport, type PickedFile } from "@/lib/api";
import { colors, font, radius, space } from "@/theme";

const KINDS = ["gas", "electric", "fire", "tool", "floor", "other"];

/** "여기 위험해요" 신고: 종류 + 사진 1장 + 한 줄 → 교사에게 바로 (교육생 말은 한국어로 번역돼 보임) */
export default function SafetyReport() {
  const { t, i18n } = useTranslation();
  const [kind, setKind] = useState("gas");
  const [text, setText] = useState("");
  const [rooms, setRooms] = useState<string[]>([]);
  const [room, setRoom] = useState("");
  const [photo, setPhoto] = useState<PickedFile | null>(null);
  const [msg, setMsg] = useState("");
  const [done, setDone] = useState(false);

  useEffect(() => {
    getSafetyMe()
      .then((d) => {
        setRooms(d.room_names ?? []);
        setRoom(d.room_names?.[0] ?? "");
      })
      .catch(() => null);
  }, []);

  const add = async (camera: boolean) => {
    const f = await pickSafetyPhoto(camera, "report");
    if (f === "denied") return setMsg(t("upload_permissionDenied"));
    if (f) setPhoto(f);
  };
  const send = async () => {
    setMsg("");
    try {
      await sendSafetyReport({ kind, text, room, lang: i18n.language }, photo);
      setDone(true);
    } catch (e) {
      setMsg(t(safetyErrorKey(e) as "error_network"));
    }
  };

  if (done) {
    return (
      <Screen footer={<AppButton label={t("sf_finish")} onPress={() => router.back()} />}>
        <Card style={{ alignItems: "center", gap: space.sm }}>
          <Ionicons name="checkmark-circle" size={48} color={colors.success} />
          <Text style={styles.big}>{t("sf_reportSent")}</Text>
          <Body muted>{t("sf_reportSentHint")}</Body>
        </Card>
      </Screen>
    );
  }
  return (
    <Screen footer={<AppButton label={t("sf_reportSend")} icon="send-outline" onPress={send} disabled={!text.trim() && !photo} />}>
      <Body muted>{t("sf_reportHint")}</Body>
      <SectionTitle>{t("sf_reportKind")}</SectionTitle>
      <Chips options={KINDS.map((k) => ({ value: k, label: t(`sf_rk_${k}`) }))} value={kind} onChange={setKind} />
      {rooms.length > 1 ? <Chips options={rooms.map((r) => ({ value: r, label: r }))} value={room} onChange={setRoom} /> : null}
      <SectionTitle>{t("sf_reportText")}</SectionTitle>
      <TextInput
        value={text}
        onChangeText={setText}
        placeholder={t("sf_reportPlaceholder")}
        placeholderTextColor={colors.faint}
        multiline
        maxLength={300}
        style={styles.input}
      />
      {photo ? (
        <Pressable onPress={() => setPhoto(null)} accessibilityLabel={t("sf_photoRemove")}>
          <Image source={{ uri: photo.uri }} style={styles.photo} />
          <Ionicons name="close-circle" size={26} color={colors.danger} style={styles.x} />
        </Pressable>
      ) : (
        <View style={{ gap: space.sm }}>
          <AppButton label={t("sf_photoTake")} icon="camera-outline" variant="secondary" onPress={() => add(true)} />
          <AppButton label={t("sf_photoPick")} icon="image-outline" variant="secondary" onPress={() => add(false)} />
        </View>
      )}
      {msg ? <Text style={styles.err}>{msg}</Text> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  big: { color: colors.text, fontSize: font.title, fontWeight: "800" },
  input: {
    minHeight: 90, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: space.md,
    color: colors.text, fontSize: font.body, textAlignVertical: "top", backgroundColor: colors.card,
  },
  photo: { width: "100%", height: 200, borderRadius: radius.md, backgroundColor: colors.cardAlt },
  x: { position: "absolute", top: 6, right: 6 },
  err: { color: colors.danger, fontSize: font.sub },
});
