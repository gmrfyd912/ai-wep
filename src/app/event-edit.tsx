import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { StyleSheet, Switch, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { KIND_STYLE } from "@/components/Notice";
import { AppButton, Body, Card, Chips, DangerZone, ErrorRetry, Field, Label, LoadingView, Screen } from "@/components/ui";
import { deleteEvent, getEvent, getSchedule, noticeErrorKey, saveEvent, type CourseName, type EventInput } from "@/lib/api";
import { useRoleGuide } from "@/lib/guide";
import { colors, font, space } from "@/theme";

type Kind = EventInput["kind"];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** 일정 넣기·고치기. 교사는 맡은 반의 수업·실습·기타, 행정·관리자는 행사·휴일·휴강도. */
export default function EventEdit() {
  const { t } = useTranslation();
  const params = useLocalSearchParams<{ id?: string; day?: string }>();
  const editId = typeof params.id === "string" && params.id ? params.id : "";
  const [courses, setCourses] = useState<CourseName[] | null>(null);
  const [canHoliday, setCanHoliday] = useState(false);
  const [v, setV] = useState<EventInput>({
    kind: "class", title: "", note: "", day: typeof params.day === "string" && DAY.test(params.day) ? params.day : "",
    end_day: null, start_time: "", end_time: "", place: "", course_ids: [], weekly: false, until: null, notice_id: null, remind: true,
  });
  const [err, setErr] = useState("");
  const [loadErr, setLoadErr] = useState("");
  useRoleGuide("eventEdit", !!courses);

  useEffect(() => {
    const today = new Date();
    const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    getSchedule(iso, iso)
      .then((r) => {
        setCourses(r.courses);
        setCanHoliday(r.can_holiday);
        if (!editId && !r.can_holiday && r.courses.length === 1) setV((x) => ({ ...x, course_ids: [r.courses[0].id] }));
        if (!editId) setV((x) => ({ ...x, day: x.day || iso }));
      })
      .catch((e) => setLoadErr(t(noticeErrorKey(e) as "error_network")));
    if (editId) {
      getEvent(editId)
        .then((e) => setV({ ...e, end_day: e.end_day ?? null, until: e.until ?? null, notice_id: e.notice_id ?? null }))
        .catch((e) => setLoadErr(t(noticeErrorKey(e) as "error_network")));
    }
  }, [editId, t]);

  if (loadErr && !courses) return <ErrorRetry text={loadErr} />;
  if (!courses) return <LoadingView />;
  const set = <K extends keyof EventInput>(k: K, x: EventInput[K]) => setV({ ...v, [k]: x });
  const kinds: Kind[] = canHoliday ? ["class", "event", "holiday", "other"] : ["class", "other"];

  const save = async () => {
    setErr("");
    if (!v.title.trim()) return setErr(t("nb_err_title_required"));
    if (!DAY.test(v.day) || (v.end_day && !DAY.test(v.end_day)) || (v.until && !DAY.test(v.until))) return setErr(t("nb_err_bad_day"));
    if ((v.start_time && !HM.test(v.start_time)) || (v.end_time && !HM.test(v.end_time))) return setErr(t("nb_err_bad_time"));
    if (!canHoliday && !v.course_ids.length) return setErr(t("nb_err_pick_course"));
    try {
      await saveEvent({ ...v, title: v.title.trim(), end_day: v.end_day || null, until: v.weekly ? v.until || null : null }, editId || undefined);
      router.back();
    } catch (e) {
      setErr(t(noticeErrorKey(e) as "error_network"));
    }
  };
  const remove = async () => {
    try {
      await deleteEvent(editId);
      router.back();
    } catch (e) {
      setErr(t(noticeErrorKey(e) as "error_network"));
    }
  };
  const toggleCourse = (c: string) => set("course_ids", v.course_ids.includes(c) ? v.course_ids.filter((x) => x !== c) : [...v.course_ids, c]);

  return (
    <Screen footer={<AppButton label={t("nb_eventSave")} icon="save-outline" onPress={save} />}>
      <Card style={{ gap: space.sm }}>
        <Label>{t("nb_eKind")}</Label>
        <Chips options={kinds.map((k) => ({ value: k, label: t(`nb_kind_${k}`) }))} value={v.kind} onChange={(k) => set("kind", k)} />
        <View style={[styles.kindBar, { backgroundColor: KIND_STYLE[v.kind].color }]} />
        {v.kind === "holiday" ? <Text style={styles.hint}>{t("nb_holidayHint")}</Text> : null}
        <Field label={t("nb_eTitle")} value={v.title} onChangeText={(x) => set("title", x)} placeholder={t(`nb_eTitleEx_${v.kind}`)} maxLength={200} />
        <Field label={t("nb_eDay")} value={v.day} onChangeText={(x) => set("day", x.trim())} placeholder="2026-12-20" />
        <Field label={t("nb_eEndDay")} value={v.end_day ?? ""} onChangeText={(x) => set("end_day", x.trim() || null)} placeholder={t("nb_eEndDayEx")} />
        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <Field label={t("nb_eStart")} value={v.start_time} onChangeText={(x) => set("start_time", x.trim())} placeholder="09:00" />
          </View>
          <View style={{ flex: 1 }}>
            <Field label={t("nb_eEnd")} value={v.end_time} onChangeText={(x) => set("end_time", x.trim())} placeholder="12:00" />
          </View>
        </View>
        <Field label={t("nb_ePlace")} value={v.place} onChangeText={(x) => set("place", x)} placeholder={t("nb_ePlaceEx")} maxLength={100} />
        <Field label={t("nb_eNote")} value={v.note} onChangeText={(x) => set("note", x)} placeholder={t("nb_eNoteEx")} multiline style={{ minHeight: 80, textAlignVertical: "top" }} maxLength={2000} />
      </Card>
      <Card style={{ gap: space.sm }}>
        <Label>{t("nb_eCourses")}</Label>
        {canHoliday ? <Text style={styles.hint}>{t("nb_eCoursesHint")}</Text> : null}
        <Chips options={courses.map((c) => ({ value: c.id, label: c.name }))} value={v.course_ids} onChange={toggleCourse} />
        {!courses.length ? <Body muted>{t("nb_noCourse")}</Body> : null}
      </Card>
      <Card style={{ gap: space.xs }}>
        <Row label={t("nb_eWeekly")} value={v.weekly} onChange={(x) => set("weekly", x)} />
        {v.weekly ? <Field label={t("nb_eUntil")} value={v.until ?? ""} onChangeText={(x) => set("until", x.trim() || null)} placeholder="2027-02-28" /> : null}
        <Row label={t("nb_eRemind")} value={v.remind} onChange={(x) => set("remind", x)} />
        <Text style={styles.hint}>{t("nb_eRemindHint")}</Text>
      </Card>
      {err ? <Text style={{ color: colors.danger }}>{err}</Text> : null}
      {editId ? (
        <DangerZone>
          <AppButton label={t("nb_eventDelete")} icon="trash-outline" variant="danger" onPress={remove} />
        </DangerZone>
      ) : null}
    </Screen>
  );
}

function Row({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={styles.switchRow}>
      <Text style={styles.label}>{label}</Text>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: colors.primary, false: colors.border }} />
    </View>
  );
}

const styles = StyleSheet.create({
  kindBar: { height: 3, borderRadius: 2 },
  hint: { color: colors.muted, fontSize: font.min, lineHeight: 18 },
  row: { flexDirection: "row", gap: space.sm },
  switchRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md, paddingVertical: 4 },
  label: { color: colors.text, fontSize: font.body, flex: 1 },
});
