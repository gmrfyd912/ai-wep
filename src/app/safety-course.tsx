import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { hhmm, itemLabel, RoomLine, stateColor } from "@/components/Safety";
import { ReportDownloads } from "@/components/ReportDownloads";
import { AppButton, Body, Card, Chips, EmptyView, ErrorRetry, ListRow, LoadingView, Screen, SectionTitle } from "@/components/ui";
import {
  getSafetyCourse, getSafetyFacilityPhotos, getSafetyReportLinks, listCourseCards, markSafetyPpe, remindSafety,
  safetyErrorKey, setSafetyReport, type SafetyCourse, type SafetyPerson,
} from "@/lib/api";
import { useRoleGuide } from "@/lib/guide";
import { useSession } from "@/state/session";
import { colors, font, radius, space } from "@/theme";

const pad = (n: number) => String(n).padStart(2, "0");
const thisMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
};

/** 교사·행정·관리자: 오늘 실습장 열기·닫기, 이번 주 당번, 보호구 점검 명단, 위험 신고, 안전 점검표 */
export default function SafetyCourseScreen() {
  const { t, i18n } = useTranslation();
  const { user } = useSession();
  const params = useLocalSearchParams<{ course?: string }>();
  const [courses, setCourses] = useState<{ id: string; name: string }[] | null>(user?.role === "teacher" ? (user.courses ?? []) : null);
  const [cid, setCid] = useState(typeof params.course === "string" ? params.course : (user?.role === "teacher" ? user.courses?.[0]?.id : "") ?? "");
  const [d, setD] = useState<SafetyCourse | null>(null);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [photos, setPhotos] = useState<{ id: string; urls: string[] } | null>(null);
  useRoleGuide("safety", !!d);

  useEffect(() => {
    if (courses) return;
    listCourseCards()
      .then((cs) => {
        setCourses(cs.map((c) => ({ id: c.id, name: c.name })));
        setCid((x) => x || cs[0]?.id || "");
      })
      .catch(() => setErr(t("error_network")));
  }, [courses, t]);

  const load = useCallback(() => {
    if (!cid) return;
    setErr("");
    getSafetyCourse(cid)
      .then(setD)
      .catch((e) => setErr(t(safetyErrorKey(e) as "error_network")));
  }, [cid, t]);
  useFocusEffect(load);

  if (err && !d) return <ErrorRetry text={err} onRetry={load} />;
  if (!courses) return <LoadingView />;
  if (!courses.length) return <EmptyView icon="people-outline" text={t("board_noCourses")} />;
  const show = d && d.course.id === cid ? d : null;
  const lang = i18n.language;

  const showPhotos = async (id: string) => {
    if (photos?.id === id) return setPhotos(null);
    try {
      setPhotos({ id, urls: (await getSafetyFacilityPhotos(id)).urls });
    } catch {
      setMsg(t("error_network"));
    }
  };
  const toggle = async (p: SafetyPerson) => {
    if (!show?.can_edit) return;
    try {
      await markSafetyPpe(cid, p.id, p.state !== "done");
      load();
    } catch (e) {
      setMsg(t(safetyErrorKey(e) as "error_network"));
    }
  };
  const remind = async () => {
    setMsg("");
    try {
      const r = await remindSafety(cid);
      setMsg(t("sf_remindSent", { n: r.n }));
    } catch (e) {
      setMsg(t(safetyErrorKey(e) as "error_network"));
    }
  };
  const handle = async (rid: string, status: "seen" | "fixed") => {
    try {
      await setSafetyReport(rid, status);
      load();
    } catch (e) {
      setMsg(t(safetyErrorKey(e) as "error_network"));
    }
  };

  return (
    <Screen>
      {courses.length > 1 ? <Chips options={courses.map((c) => ({ value: c.id, label: c.name }))} value={cid} onChange={setCid} /> : null}
      {!show ? (
        <LoadingView />
      ) : (
        <>
          {!show.duty_set ? (
            <Card style={{ gap: space.sm, borderWidth: 2, borderColor: colors.primary }}>
              <Text style={styles.big}>{t("sf_setupTitle")}</Text>
              <Body muted>{t("sf_setupHint")}</Body>
              {show.can_edit ? <AppButton label={t("sf_rosterTitle")} icon="people-outline" onPress={() => router.push({ pathname: "/safety-roster", params: { course: cid } })} /> : null}
            </Card>
          ) : null}

          <SectionTitle>{t("sf_roomsTitle")}</SectionTitle>
          <Card style={{ gap: space.sm }}>
            {Object.entries(show.rooms).map(([name, r]) => (
              <View key={name} style={{ gap: 4 }}>
                <RoomLine name={name} r={r} />
                <View style={styles.photoBtns}>
                  {(["windows", "open", "close"] as const).map((k) =>
                    r[k] && r[k]!.photos ? (
                      <Pressable key={k} onPress={() => showPhotos(r[k]!.id)} style={styles.photoBtn}>
                        <Ionicons name="image-outline" size={16} color={colors.primaryText} />
                        <Text style={styles.photoBtnText}>{t(`sf_kind_${k}`)}</Text>
                      </Pressable>
                    ) : null,
                  )}
                </View>
                {photos && Object.values({ a: r.windows, b: r.open, c: r.close }).some((x) => x?.id === photos.id) ? (
                  <View style={styles.photos}>
                    {photos.urls.map((u) => (
                      <Image key={u} source={{ uri: u }} style={styles.photo} />
                    ))}
                  </View>
                ) : null}
              </View>
            ))}
            <Body muted>{t("sf_roomsHint", { open: show.open_by, close: show.close_by })}</Body>
            {show.can_edit ? (
              <AppButton label={t("sf_teacherDo")} icon="key-outline" variant="secondary" onPress={() => router.push({ pathname: "/safety-duty", params: { course: cid } })} />
            ) : null}
          </Card>

          <SectionTitle>{t("sf_dutyTitle")}</SectionTitle>
          <Card style={{ gap: space.xs }}>
            <Text style={styles.line}>
              {t("sf_dutyThis")}: {show.duty.names.map((n, k) => `${show.duty.nos[k]}. ${n}${show.duty.linked[k] ? "" : ` (${t("sf_noAccount")})`}`).join(", ") || t("sf_dutyNone")}
            </Text>
            <Text style={styles.line}>
              {t("sf_dutyNext")}: {show.duty.next_names.map((n, k) => `${show.duty.next_nos[k]}. ${n}`).join(", ") || "-"}
            </Text>
            {show.duty.friday ? (
              <Body muted>{show.duty.handover ? t("sf_handoverAt", { time: hhmm(show.duty.handover.at) }) : t("sf_handoverWait")}</Body>
            ) : null}
          </Card>
          <ListRow
            icon="people-outline"
            title={t("sf_rosterTitle")}
            desc={t("sf_rosterDesc", { n: show.roster_count })}
            onPress={() => router.push({ pathname: "/safety-roster", params: { course: cid } })}
          />

          <SectionTitle>{t("sf_ppeTitle")}</SectionTitle>
          <Card style={{ gap: space.sm }}>
            <Text style={styles.line}>{t("sf_ppeCounts", { done: show.counts.done, missing: show.counts.missing, none: show.counts.none })}</Text>
            <Body muted>{show.can_edit ? t("sf_ppeTapHint") : t("sf_ppeLegend")}</Body>
            {show.people.map((p) => {
              const [bg, fg] = stateColor(p.state);
              return (
                <Pressable key={p.id} onPress={() => toggle(p)} style={styles.person} disabled={!show.can_edit}>
                  <Text style={styles.no}>{p.no ?? "-"}</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.name}>{p.name}</Text>
                    {p.missing.length ? (
                      <Text style={styles.miss}>{p.missing.map((k) => itemLabel(t, show.ppe_items.find((x) => x.key === k) ?? k, lang)).join(", ")}</Text>
                    ) : null}
                    {p.ai_missing.length ? <Text style={styles.ai}>{t("sf_aiSaw", { list: p.ai_missing.map((k) => t(`sf_ai_${k}`)).join(", ") })}</Text> : null}
                  </View>
                  <View style={[styles.pill, { backgroundColor: bg }]}>
                    <Text style={[styles.pillText, { color: fg }]}>
                      {t(`sf_state_${p.state}`)}
                      {p.at ? ` ${hhmm(p.at)}` : ""}
                      {p.by === "teacher" ? ` · ${t("sf_byTeacher")}` : ""}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
            {show.can_edit && show.counts.done < show.people.length ? (
              <AppButton label={t("sf_remind")} icon="notifications-outline" variant="secondary" onPress={remind} />
            ) : null}
          </Card>

          <SectionTitle>{t("sf_reportsTitle")}</SectionTitle>
          {show.reports.length ? (
            show.reports.map((r) => (
              <Card key={r.id} style={{ gap: space.sm }}>
                <Text style={styles.name}>
                  {t(`sf_rk_${r.kind}`)} · {r.room} · {r.name} · {hhmm(r.created_at)}
                </Text>
                {r.text_ko || r.text ? <Text style={styles.line}>{r.text_ko || r.text}</Text> : null}
                {r.text_ko && r.text && r.text_ko !== r.text ? <Body muted>{r.text}</Body> : null}
                {r.photo_url ? <Image source={{ uri: r.photo_url }} style={styles.reportPhoto} /> : null}
                <Text style={styles.status}>{t(`sf_rs_${r.status}`)}</Text>
                {show.can_edit ? (
                  <View style={styles.pair}>
                    {r.status === "open" ? (
                      <View style={{ flex: 1 }}>
                        <AppButton label={t("sf_rs_seenBtn")} variant="secondary" onPress={() => handle(r.id, "seen")} />
                      </View>
                    ) : null}
                    <View style={{ flex: 1 }}>
                      <AppButton label={t("sf_rs_fixedBtn")} icon="checkmark" onPress={() => handle(r.id, "fixed")} />
                    </View>
                  </View>
                ) : null}
              </Card>
            ))
          ) : (
            <Body muted>{t("sf_reportsNone")}</Body>
          )}

          <SectionTitle>{t("sf_bookTitle")}</SectionTitle>
          <ReportDownloads title={`${show.course.name} · ${thisMonth().replace("-", ".")}`} hint={t("sf_bookHint")} getLinks={() => getSafetyReportLinks(cid, thisMonth())} />
          {msg ? <Body muted>{msg}</Body> : null}
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  big: { color: colors.text, fontSize: font.title, fontWeight: "800" },
  line: { color: colors.text, fontSize: font.body, lineHeight: 22 },
  person: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: 6, borderTopWidth: 1, borderTopColor: colors.border },
  no: { width: 28, color: colors.muted, fontSize: font.sub, textAlign: "center" },
  name: { color: colors.text, fontSize: font.body, fontWeight: "700" },
  miss: { color: colors.warning, fontSize: font.min },
  ai: { color: colors.muted, fontSize: font.min },
  pill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  pillText: { fontSize: font.min, fontWeight: "700" },
  photoBtns: { flexDirection: "row", gap: space.sm, flexWrap: "wrap" },
  photoBtn: { flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 4, paddingHorizontal: 8, borderRadius: radius.sm, backgroundColor: colors.primaryDim },
  photoBtnText: { color: colors.primaryText, fontSize: font.min, fontWeight: "700" },
  photos: { flexDirection: "row", gap: space.sm, flexWrap: "wrap" },
  photo: { width: 140, height: 140, borderRadius: radius.md, backgroundColor: colors.cardAlt },
  reportPhoto: { width: "100%", height: 200, borderRadius: radius.md, backgroundColor: colors.cardAlt },
  status: { color: colors.muted, fontSize: font.sub, fontWeight: "700" },
  pair: { flexDirection: "row", gap: space.sm },
});
