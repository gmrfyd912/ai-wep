import Ionicons from "@expo/vector-icons/Ionicons";
import * as DocumentPicker from "expo-document-picker";
import { useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";

import { pickSafetyPhoto } from "@/components/Safety";
import { AppButton, Body, Card, Chips, DangerZone, ErrorRetry, LoadingView, Screen, SectionTitle } from "@/components/ui";
import {
  deleteSafetyRow, editSafetyRow, getSafetyRoster, readSafetyRoster, safetyErrorKey, saveSafetyRoster, setSafetyDuty,
  type PickedFile, type SafetyDraftRow, type SafetyRoster, type SafetyRosterRow,
} from "@/lib/api";
import { useRoleGuide } from "@/lib/guide";
import { colors, font, radius, space } from "@/theme";

/** "1 홍길동" 처럼 한 줄에 번호와 이름 (번호가 없으면 차례대로) */
function parseLines(text: string, start: number): SafetyDraftRow[] {
  const out: SafetyDraftRow[] = [];
  let k = start;
  for (const raw of text.split(/\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = line.match(/^(\d{1,3})[.\s,)\t-]+(.+)$/);
    if (m) {
      out.push({ no: Number(m[1]), name: m[2].trim() });
      k = Number(m[1]) + 1;
    } else {
      out.push({ no: k, name: line });
      k += 1;
    }
  }
  return out;
}

/** 반 명단(번호·이름)과 당번 순번: 과정 시작 때 파일·사진·직접 입력 → 첫 당번 → 번호 순서로 2명씩 한 주. 퇴교는 빼고 이어짐 */
export default function SafetyRosterScreen() {
  const { t } = useTranslation();
  const p = useLocalSearchParams<{ course?: string }>();
  const cid = typeof p.course === "string" ? p.course : "";
  const [d, setD] = useState<SafetyRoster | null>(null);
  const [err, setErr] = useState("");
  const [draft, setDraft] = useState<SafetyDraftRow[] | null>(null);
  const [typed, setTyped] = useState("");
  const [first, setFirst] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  useRoleGuide("safetyRoster", !!d);

  const load = useCallback(() => {
    if (!cid) return;
    setErr("");
    getSafetyRoster(cid)
      .then((r) => {
        setD(r);
        if (!r.rows.length) setDraft((x) => x ?? []);
      })
      .catch((e) => setErr(t(safetyErrorKey(e) as "error_network")));
  }, [cid, t]);
  useEffect(load, [load]);

  if (err && !d) return <ErrorRetry text={err} onRetry={load} />;
  if (!d) return <LoadingView />;
  const fail = (e: unknown) => setMsg(t(safetyErrorKey(e) as "error_network"));

  const readFile = async (f: PickedFile) => {
    setBusy(true);
    setMsg("");
    try {
      const r = await readSafetyRoster(cid, f);
      setDraft(r.rows);
      setFirst(r.rows[0]?.no ?? null);
      setMsg(t("sf_rosterReadOk", { n: r.rows.length }));
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const pickFile = async () => {
    const r = await DocumentPicker.getDocumentAsync({
      type: ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "text/csv", "text/comma-separated-values", "application/pdf", "image/*"],
      copyToCacheDirectory: true,
    });
    if (r.canceled || !r.assets[0]) return;
    const a = r.assets[0];
    await readFile({ uri: a.uri, name: a.name, mimeType: a.mimeType, file: a.file ?? null });
  };
  const pickPhoto = async (camera: boolean) => {
    const f = await pickSafetyPhoto(camera, "roster");
    if (f === "denied") return setMsg(t("upload_permissionDenied"));
    if (f) await readFile(f);
  };
  const addTyped = () => {
    const start = Math.max(0, ...(draft ?? []).map((r) => r.no)) + 1;
    const rows = parseLines(typed, start);
    if (!rows.length) return;
    const merged = [...(draft ?? []).filter((r) => !rows.some((x) => x.no === r.no)), ...rows].sort((a, b) => a.no - b.no);
    setDraft(merged);
    setFirst((f) => f ?? merged[0]?.no ?? null);
    setTyped("");
  };
  const saveDraft = async () => {
    if (!draft?.length) return;
    setBusy(true);
    setMsg("");
    try {
      setD(await saveSafetyRoster(cid, draft, first));
      setDraft(null);
      setMsg(t("sf_rosterSaved"));
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const act = async (fn: () => Promise<unknown>) => {
    setMsg("");
    try {
      await fn();
      load();
    } catch (e) {
      fail(e);
    }
  };

  if (draft) {
    return (
      <Screen footer={<AppButton label={t("sf_rosterSave")} icon="save-outline" onPress={saveDraft} disabled={!draft.length || first == null} loading={busy} />}>
        <Body muted>{t("sf_rosterInputHint")}</Body>
        <AppButton label={t("sf_rosterFile")} icon="document-outline" variant="secondary" onPress={pickFile} disabled={busy} />
        <View style={styles.pair}>
          <View style={{ flex: 1 }}>
            <AppButton label={t("sf_photoTake")} icon="camera-outline" variant="secondary" onPress={() => pickPhoto(true)} disabled={busy} />
          </View>
          <View style={{ flex: 1 }}>
            <AppButton label={t("sf_photoPick")} icon="image-outline" variant="secondary" onPress={() => pickPhoto(false)} disabled={busy} />
          </View>
        </View>
        {busy ? <Body muted>{t("sf_rosterReading")}</Body> : null}
        <SectionTitle>{t("sf_rosterType")}</SectionTitle>
        <TextInput
          value={typed}
          onChangeText={setTyped}
          placeholder={"1 홍길동\n2 Nguyen Van A"}
          placeholderTextColor={colors.faint}
          multiline
          style={styles.input}
        />
        <AppButton label={t("sf_rosterAddLines")} icon="add" variant="secondary" onPress={addTyped} disabled={!typed.trim()} />
        {draft.length ? (
          <>
            <SectionTitle>{t("sf_rosterDraft", { n: draft.length })}</SectionTitle>
            <Card style={{ gap: 4 }}>
              {draft.map((r, k) => (
                <View key={`${r.no}-${k}`} style={styles.draftRow}>
                  <TextInput
                    value={String(r.no)}
                    keyboardType="number-pad"
                    onChangeText={(x) => setDraft(draft.map((y, j) => (j === k ? { ...y, no: Number(x.replace(/\D/g, "")) || 0 } : y)))}
                    style={[styles.cell, { width: 52 }]}
                    accessibilityLabel={t("sf_no")}
                  />
                  <TextInput
                    value={r.name}
                    onChangeText={(x) => setDraft(draft.map((y, j) => (j === k ? { ...y, name: x } : y)))}
                    style={[styles.cell, { flex: 1 }]}
                    accessibilityLabel={t("sf_name")}
                  />
                  <Pressable onPress={() => setDraft(draft.filter((_, j) => j !== k))} hitSlop={8} accessibilityLabel={t("sf_rowDelete")}>
                    <Ionicons name="close-circle-outline" size={22} color={colors.danger} />
                  </Pressable>
                </View>
              ))}
            </Card>
            <SectionTitle>{t("sf_firstDuty")}</SectionTitle>
            <Body muted>{t("sf_firstDutyHint")}</Body>
            <Chips options={draft.map((r) => ({ value: String(r.no), label: `${r.no}. ${r.name}` }))} value={first != null ? String(first) : ""} onChange={(v) => setFirst(Number(v))} />
          </>
        ) : null}
        {d.rows.length ? <AppButton label={t("common_cancel")} variant="secondary" onPress={() => setDraft(null)} /> : null}
        {msg ? <Body muted>{msg}</Body> : null}
      </Screen>
    );
  }

  const active = d.rows.filter((r) => r.status === "active");
  const nameOf = (uid: string | null) => d.students.find((s) => s.id === uid)?.name;
  return (
    <Screen>
      <SectionTitle>{t("sf_weeksTitle")}</SectionTitle>
      <Card style={{ gap: 4 }}>
        {d.weeks.length ? (
          d.weeks.map((w, k) => (
            <View key={w.week} style={styles.week}>
              <Text style={[styles.weekDate, k === 0 && { color: colors.primaryText, fontWeight: "800" }]}>
                {k === 0 ? t("sf_thisWeek") : `${w.week.slice(5).replace("-", "/")}~`}
              </Text>
              <Text style={[styles.weekNames, k === 0 && { fontWeight: "800" }]}>{w.nos.map((n, j) => `${n}. ${w.names[j]}`).join(", ")}</Text>
            </View>
          ))
        ) : (
          <Body muted>{t("sf_noFirstDuty")}</Body>
        )}
      </Card>
      {d.can_edit && active.length ? (
        <>
          <Body muted>{t("sf_changeDutyHint")}</Body>
          <Chips
            options={active.map((r) => ({ value: String(r.no), label: `${r.no}. ${r.name}` }))}
            value={d.weeks[0] ? String(d.weeks[0].nos[0]) : ""}
            onChange={(v) => act(async () => setD(await setSafetyDuty(cid, Number(v))))}
          />
        </>
      ) : null}

      <SectionTitle>{t("sf_rosterList", { n: active.length })}</SectionTitle>
      <Card style={{ gap: 2 }}>
        {d.rows.map((r) => (
          <RowView
            key={r.id}
            r={r}
            open={open === r.id}
            onToggle={() => setOpen(open === r.id ? null : r.id)}
            account={nameOf(r.user_id)}
            students={d.students}
            canEdit={d.can_edit}
            act={act}
          />
        ))}
      </Card>
      {d.can_edit ? <AppButton label={t("sf_rosterAgain")} icon="cloud-upload-outline" variant="secondary" onPress={() => setDraft([])} /> : null}
      {msg ? <Body muted>{msg}</Body> : null}
    </Screen>
  );
}

function RowView({
  r, open, onToggle, account, students, canEdit, act,
}: {
  r: SafetyRosterRow; open: boolean; onToggle: () => void; account?: string; students: { id: string; name: string }[]; canEdit: boolean;
  act: (fn: () => Promise<unknown>) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(r.name);
  const [no, setNo] = useState(String(r.no));
  const left = r.status === "left";
  return (
    <View style={styles.row}>
      <Pressable onPress={canEdit ? onToggle : undefined} style={styles.rowHead}>
        <Text style={[styles.no, left && styles.leftText]}>{r.no}</Text>
        <View style={{ flex: 1 }}>
          <Text style={[styles.name, left && styles.leftText]}>{r.name}</Text>
          <Text style={styles.sub}>{left ? t("sf_left") : account ? t("sf_linked", { name: account }) : t("sf_noAccount")}</Text>
        </View>
        {canEdit ? <Ionicons name={open ? "chevron-up" : "chevron-down"} size={18} color={colors.faint} /> : null}
      </Pressable>
      {open ? (
        <View style={{ gap: space.sm, paddingBottom: space.sm }}>
          <View style={styles.draftRow}>
            <TextInput value={no} onChangeText={(x) => setNo(x.replace(/\D/g, ""))} keyboardType="number-pad" style={[styles.cell, { width: 52 }]} accessibilityLabel={t("sf_no")} />
            <TextInput value={name} onChangeText={setName} style={[styles.cell, { flex: 1 }]} accessibilityLabel={t("sf_name")} />
          </View>
          <AppButton
            label={t("common_save")}
            variant="secondary"
            disabled={!name.trim() || !no || (name === r.name && Number(no) === r.no)}
            onPress={() => act(() => editSafetyRow(r.id, { name, no: Number(no) }))}
          />
          <Body muted>{t("sf_linkHint")}</Body>
          <Chips options={students.map((s) => ({ value: s.id, label: s.name }))} value={r.user_id ?? ""} onChange={(v) => act(() => editSafetyRow(r.id, { user_id: v }))} />
          <AppButton
            label={left ? t("sf_unleave") : t("sf_leave")}
            icon={left ? "arrow-undo-outline" : "exit-outline"}
            variant="secondary"
            onPress={() => act(() => editSafetyRow(r.id, { status: left ? "active" : "left" }))}
          />
          <DangerZone>
            <AppButton label={t("sf_rowDelete")} icon="trash-outline" variant="danger" onPress={() => act(() => deleteSafetyRow(r.id))} />
          </DangerZone>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  pair: { flexDirection: "row", gap: space.sm },
  input: {
    minHeight: 100, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: space.md,
    color: colors.text, fontSize: font.body, textAlignVertical: "top", backgroundColor: colors.card,
  },
  draftRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  cell: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, paddingVertical: 6, paddingHorizontal: 8, color: colors.text, fontSize: font.body },
  week: { flexDirection: "row", gap: space.md, paddingVertical: 4 },
  weekDate: { width: 72, color: colors.muted, fontSize: font.sub },
  weekNames: { flex: 1, color: colors.text, fontSize: font.sub },
  row: { borderTopWidth: 1, borderTopColor: colors.border },
  rowHead: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: 8 },
  no: { width: 32, color: colors.text, fontSize: font.body, fontWeight: "800", textAlign: "center" },
  name: { color: colors.text, fontSize: font.body, fontWeight: "700" },
  sub: { color: colors.muted, fontSize: font.min },
  leftText: { color: colors.faint, textDecorationLine: "line-through" },
});
