import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { itemLabel, pickSafetyPhotos, RoomLine } from "@/components/Safety";
import { AppButton, Body, Card, Chips, EmptyView, ErrorRetry, LoadingView, Screen, SectionTitle } from "@/components/ui";
import {
  getSafetyCourse, getSafetyMe, safetyErrorKey, sendSafetyFacility,
  type PickedFile, type SafetyKind, type SafetyRoom,
} from "@/lib/api";
import { useGuide } from "@/lib/guide";
import { useSession } from "@/state/session";
import { colors, font, radius, space } from "@/theme";

const ITEMS: Record<SafetyKind, string[]> = {
  windows: ["windows_open"],
  open: ["air_open", "oxygen_open", "ethylene_open", "argon_open", "power_on"],
  close: ["windows_close", "air_close", "oxygen_close", "ethylene_close", "argon_close", "power_off"],
};
const PHOTOS: Record<SafetyKind, [number, number]> = { windows: [1, 10], open: [0, 10], close: [1, 10] };
const KINDS: SafetyKind[] = ["windows", "open", "close"];

/** 당번(또는 교사): 아침 창문 열기 사진 → 실습장 투입 때 밸브·전원 열기 → 실습 끝 닫기 사진 */
export default function SafetyDuty() {
  const { t, i18n } = useTranslation();
  const { user } = useSession();
  const p = useLocalSearchParams<{ kind?: string; course?: string }>();
  const [cid, setCid] = useState(typeof p.course === "string" ? p.course : "");
  const [rooms, setRooms] = useState<Record<string, SafetyRoom> | null>(null);
  const [names, setNames] = useState<string[]>([]);
  const [canDo, setCanDo] = useState(false);
  const [err, setErr] = useState("");
  const [kind, setKind] = useState<SafetyKind>(KINDS.includes(p.kind as SafetyKind) ? (p.kind as SafetyKind) : "windows");
  const [room, setRoom] = useState("");
  const [checked, setChecked] = useState<string[]>([]);
  const [argon, setArgon] = useState(false);
  const [photos, setPhotos] = useState<PickedFile[]>([]);
  const [msg, setMsg] = useState("");
  const [done, setDone] = useState(false);
  useGuide("student.safetyDuty", user?.role === "student" && !!rooms);

  const load = useCallback(() => {
    setErr("");
    if (user?.role === "student") {
      getSafetyMe()
        .then((d) => {
          setCid(d.course ?? "");
          setRooms(d.rooms ?? {});
          setNames(d.room_names ?? Object.keys(d.rooms ?? {}));
          setCanDo(!!d.duty?.me);
        })
        .catch((e) => setErr(t(safetyErrorKey(e) as "error_network")));
    } else if (cid) {
      getSafetyCourse(cid)
        .then((d) => {
          setRooms(d.rooms);
          setNames(Object.keys(d.rooms));
          setCanDo(d.can_edit);
        })
        .catch((e) => setErr(t(safetyErrorKey(e) as "error_network")));
    }
  }, [user?.role, cid, t]);
  useEffect(load, [load]);
  useEffect(() => {
    if (!room && names.length) setRoom(names[0]);
  }, [names, room]);
  useEffect(() => {
    setChecked([]);
    setPhotos([]);
    setMsg("");
    setDone(false);
  }, [kind, room]);

  if (err && !rooms) return <ErrorRetry text={err} onRetry={load} />;
  if (!rooms) return <LoadingView />;
  if (!canDo) return <EmptyView icon="key-outline" text={t("sf_notDuty")} />;
  const r = rooms[room];
  const usedArgon = kind === "close" && !!r?.argon;
  const list = ITEMS[kind].filter((k) => (k === "argon_open" ? argon : k === "argon_close" ? usedArgon : true));
  const [lo, hi] = PHOTOS[kind];
  const ready = list.every((k) => checked.includes(k)) && photos.length >= lo;
  const toggle = (k: string) => setChecked((c) => (c.includes(k) ? c.filter((x) => x !== k) : [...c, k]));

  const addPhoto = async (camera: boolean) => {
    setMsg("");
    const f = await pickSafetyPhotos(camera, kind, hi - photos.length);
    if (f === "denied") return setMsg(t("upload_permissionDenied"));
    if (f) setPhotos((ps) => [...ps, ...f].slice(0, hi));
  };
  const send = async () => {
    setMsg("");
    try {
      const res = await sendSafetyFacility({ course_id: cid, room, kind, items: list.filter((k) => checked.includes(k)), argon: kind === "open" && argon }, photos);
      setRooms(res.rooms);
      setDone(true);
    } catch (e) {
      setMsg(t(safetyErrorKey(e) as "error_network"));
    }
  };

  return (
    <Screen
      footer={
        done ? (
          <AppButton label={t("sf_finish")} onPress={() => router.back()} />
        ) : (
          <AppButton label={t("sf_dutySend")} icon="cloud-upload-outline" onPress={send} disabled={!ready} />
        )
      }
    >
      <Chips options={KINDS.map((k) => ({ value: k, label: t(`sf_kind_${k}`) }))} value={kind} onChange={setKind} />
      {names.length > 1 ? <Chips options={names.map((n) => ({ value: n, label: n }))} value={room} onChange={setRoom} /> : null}
      {r ? (
        <Card>
          <RoomLine name={room} r={r} />
        </Card>
      ) : null}
      <Body muted>{t(`sf_kindHint_${kind}`)}</Body>
      {done ? (
        <Card style={{ alignItems: "center", gap: space.sm }}>
          <Ionicons name="checkmark-circle" size={48} color={colors.success} />
          <Text style={styles.big}>{t("sf_dutySent")}</Text>
        </Card>
      ) : (
        <>
          {kind === "open" ? (
            <Pressable style={styles.check} onPress={() => setArgon(!argon)}>
              <Ionicons name={argon ? "checkbox" : "square-outline"} size={24} color={argon ? colors.primary : colors.faint} />
              <Text style={styles.checkText}>{t("sf_useArgon")}</Text>
            </Pressable>
          ) : null}
          <SectionTitle>{t("sf_checkTitle")}</SectionTitle>
          <Card style={{ gap: 2 }}>
            {list.map((k) => (
              <Pressable key={k} style={styles.check} onPress={() => toggle(k)} accessibilityRole="checkbox" accessibilityState={{ checked: checked.includes(k) }}>
                <Ionicons name={checked.includes(k) ? "checkbox" : "square-outline"} size={26} color={checked.includes(k) ? colors.success : colors.faint} />
                <Text style={styles.checkText}>{itemLabel(t, k, i18n.language)}</Text>
              </Pressable>
            ))}
          </Card>
          <SectionTitle>{lo ? t("sf_photoNeed", { n: lo, max: hi }) : t("sf_photoOptional")}</SectionTitle>
          <View style={styles.photos}>
            {photos.map((f, k) => (
              <Pressable key={f.uri} onPress={() => setPhotos((ps) => ps.filter((_, j) => j !== k))} accessibilityLabel={t("sf_photoRemove")}>
                <Image source={{ uri: f.uri }} style={styles.thumb} />
                <Ionicons name="close-circle" size={22} color={colors.danger} style={styles.x} />
              </Pressable>
            ))}
          </View>
          {photos.length < hi ? (
            <View style={{ gap: space.sm }}>
              <AppButton label={t("sf_photoTake")} icon="camera-outline" variant="secondary" onPress={() => addPhoto(true)} />
              <AppButton label={t("sf_photoPick")} icon="image-outline" variant="secondary" onPress={() => addPhoto(false)} />
            </View>
          ) : null}
          <Body muted>{t(`sf_photoWhat_${kind}`)}</Body>
        </>
      )}
      {msg ? <Text style={styles.err}>{msg}</Text> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  big: { color: colors.text, fontSize: font.title, fontWeight: "800" },
  check: { flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: 10 },
  checkText: { color: colors.text, fontSize: font.body, flex: 1 },
  photos: { flexDirection: "row", gap: space.sm, flexWrap: "wrap" },
  thumb: { width: 96, height: 96, borderRadius: radius.md, backgroundColor: colors.cardAlt },
  x: { position: "absolute", top: -6, right: -6 },
  err: { color: colors.danger, fontSize: font.sub },
});
