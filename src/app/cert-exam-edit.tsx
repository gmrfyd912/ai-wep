import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";

import { Conditions, testName } from "@/components/Cert";
import { AppButton, Card, EmptyView, Field, Label, LoadingView, Screen } from "@/components/ui";
import {
  certErrorKey,
  createCertExam,
  editCertExam,
  getCertExam,
  getCourseBoard,
  listCertTests,
  type CertTest,
  type StudentCard,
} from "@/lib/api";
import { localText, parseLocal } from "@/lib/assess";
import { colors, font, radius, space } from "@/theme";

const SHOW = 12; // 검색 결과를 한 번에 보여 줄 수

/** 선급 시험 잡기·고치기 (교사·관리자): 시험 종류, 날짜·시간, 장소, 기준 시간, 응시자. retry = 재시험(떨어진 사람만 미리 고름) */
export default function CertExamEdit() {
  const { t } = useTranslation();
  const p = useLocalSearchParams<{ course?: string; id?: string; retry?: string }>();
  const editId = typeof p.id === "string" ? p.id : "";
  const retry = typeof p.retry === "string" ? p.retry : "";
  const [cid, setCid] = useState(typeof p.course === "string" ? p.course : "");
  const [tests, setTests] = useState<CertTest[] | null>(null);
  const [students, setStudents] = useState<StudentCard[] | null>(null);
  const [testId, setTestId] = useState("");
  const [q, setQ] = useState("");
  const [when, setWhen] = useState(() => {
    const d = new Date(Date.now() + 7 * 86400000);
    d.setHours(9, 0, 0, 0);
    return localText(d);
  });
  const [place, setPlace] = useState("");
  const [std, setStd] = useState("");
  const [note, setNote] = useState("");
  const [takers, setTakers] = useState<string[]>([]);
  const [err, setErr] = useState("");
  const [ready, setReady] = useState(!editId && !retry);

  useEffect(() => {
    listCertTests()
      .then((r) => setTests(r.items))
      .catch(() => setErr(t("error_network")));
    const src = editId || retry;
    if (src) {
      getCertExam(src)
        .then((e) => {
          setCid(e.course_id);
          setTestId(e.test?.id ?? "");
          setPlace(e.place);
          if (editId) {
            setWhen(localText(new Date(e.exam_at)));
            setStd(e.std_minutes ? String(e.std_minutes) : "");
            setNote(e.note);
            setTakers(e.students.map((s) => s.id));
          } else {
            setTakers(e.students.filter((s) => s.result === "fail" || s.result === "absent").map((s) => s.id));
          }
          setReady(true);
        })
        .catch(() => setErr(t("error_network")));
    }
  }, [editId, retry, t]);

  useEffect(() => {
    if (!cid) return;
    getCourseBoard(cid)
      .then((b) => {
        const act = b.students.filter((s) => s.status === "active");
        setStudents(act);
        if (!editId && !retry) setTakers(act.map((s) => s.id));
      })
      .catch(() => setErr(t("error_network")));
  }, [cid, editId, retry, t]);

  const test = tests?.find((x) => x.id === testId) ?? null;
  const found = useMemo(() => {
    const k = q.trim().toUpperCase();
    return (tests ?? []).filter((x) => !k || `${x.test_no} ${x.code} ${x.process} ${x.material}`.toUpperCase().includes(k)).slice(0, SHOW);
  }, [tests, q]);

  if (!tests || !students || !ready) return err ? <EmptyView icon="alert-circle-outline" text={err} /> : <LoadingView />;
  if (!tests.length) return <EmptyView icon="ribbon-outline" text={t("ce_noTests")} />;

  const toggle = (id: string) => setTakers((x) => (x.includes(id) ? x.filter((y) => y !== id) : [...x, id]));
  const save = async () => {
    setErr("");
    const at = parseLocal(when);
    if (!test) return setErr(t("ce_err_pickTest"));
    if (!at) return setErr(t("as_err_timeFormat"));
    if (!takers.length) return setErr(t("ce_err_no_takers"));
    const v = { test_id: test.id, exam_at: at.toISOString(), place: place.trim(), std_minutes: Number(std) || null, note: note.trim(), takers, retry_of: retry || null };
    try {
      if (editId) {
        await editCertExam(editId, v);
        router.back();
      } else {
        const r = await createCertExam(cid, v);
        router.replace({ pathname: "/cert-exam", params: { id: r.id } });
      }
    } catch (e) {
      setErr(t(certErrorKey(e) as "error_network"));
    }
  };

  return (
    <Screen footer={<AppButton label={editId ? t("ce_saveExam") : t("ce_newExam")} icon="checkmark" onPress={save} />}>
      {retry ? <Text style={styles.hint}>{t("ce_retryHint")}</Text> : null}
      <Label>{t("ce_pickTest")}</Label>
      {test ? (
        <Card style={{ gap: space.sm }}>
          <View style={styles.row}>
            <Text style={styles.name}>{testName(test)}</Text>
            {!editId && !retry ? (
              <Pressable onPress={() => setTestId("")} hitSlop={10}>
                <Text style={styles.link}>{t("ce_change")}</Text>
              </Pressable>
            ) : null}
          </View>
          <Conditions test={test} showRange={false} />
        </Card>
      ) : (
        <Card style={{ gap: space.sm }}>
          <TextInput
            value={q}
            onChangeText={setQ}
            placeholder={t("ce_searchTest")}
            placeholderTextColor={colors.faint}
            style={styles.input}
            autoCapitalize="characters"
            accessibilityLabel={t("ce_searchTest")}
          />
          {found.map((x) => (
            <Pressable key={x.id} onPress={() => setTestId(x.id)} style={({ pressed }) => [styles.pick, pressed && { opacity: 0.6 }]}>
              <Text style={styles.pickNo}>{x.test_no}</Text>
              <Text style={styles.pickCode} numberOfLines={1}>{x.code}</Text>
              <Text style={styles.small}>{x.positions.join("+")}</Text>
            </Pressable>
          ))}
          {!found.length ? <Text style={styles.small}>{t("ce_searchNone")}</Text> : null}
        </Card>
      )}

      <Field label={t("ce_when")} value={when} onChangeText={setWhen} placeholder="2026-12-20 09:00" />
      <Text style={styles.small}>{t("as_open_timeHint")}</Text>
      <Field label={t("ce_place")} value={place} onChangeText={setPlace} placeholder={t("ce_placeEx")} />
      <Field
        label={t("ce_std")}
        value={std}
        onChangeText={(x) => setStd(x.replace(/\D/g, "").slice(0, 3))}
        keyboardType="number-pad"
        placeholder={t("ce_stdPh", { n: test?.std_minutes ?? 90 })}
      />
      <Text style={styles.small}>{t("ce_stdHint")}</Text>
      <Field label={t("ce_note")} value={note} onChangeText={setNote} placeholder={t("ce_noteEx")} />

      <View style={styles.row}>
        <Label>{t("ce_takers", { n: takers.length })}</Label>
        <View style={{ flex: 1 }} />
        <Pressable onPress={() => setTakers(takers.length === students.length ? [] : students.map((s) => s.id))} hitSlop={10}>
          <Text style={styles.link}>{takers.length === students.length ? t("ce_none") : t("ce_all")}</Text>
        </Pressable>
      </View>
      <Card style={{ gap: 2 }}>
        {students.map((s) => {
          const on = takers.includes(s.id);
          return (
            <Pressable key={s.id} onPress={() => toggle(s.id)} style={styles.stu} accessibilityRole="checkbox" accessibilityState={{ checked: on }}>
              <Ionicons name={on ? "checkbox" : "square-outline"} size={22} color={on ? colors.primary : colors.faint} />
              <Text style={styles.stuName}>{s.name}</Text>
            </Pressable>
          );
        })}
        {!students.length ? <Text style={styles.small}>{t("ce_noStudents")}</Text> : null}
      </Card>
      {err ? <Text style={styles.err}>{err}</Text> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: space.sm },
  name: { flex: 1, color: colors.text, fontSize: font.title, fontWeight: "800" },
  link: { color: colors.primaryText, fontSize: font.sub, fontWeight: "700" },
  hint: { color: colors.muted, fontSize: font.sub, lineHeight: 20 },
  small: { color: colors.muted, fontSize: font.min, lineHeight: 18 },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, paddingHorizontal: space.md, paddingVertical: 10, color: colors.text, fontSize: font.body },
  pick: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.border },
  pickNo: { color: colors.text, fontSize: font.body, fontWeight: "800", width: 56 },
  pickCode: { flex: 1, color: colors.text, fontSize: font.sub },
  stu: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: 8 },
  stuName: { color: colors.text, fontSize: font.body },
  err: { color: colors.danger, fontSize: font.sub },
});
