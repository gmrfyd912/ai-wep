import Ionicons from "@expo/vector-icons/Ionicons";
import * as DocumentPicker from "expo-document-picker";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { Redirect, router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";

import { testName } from "@/components/Cert";
import { AppButton, Body, Card, Chips, DangerZone, Field, ListRow, Screen, SectionTitle } from "@/components/ui";
import {
  certErrorKey,
  deleteCertTest,
  extractCertTests,
  getCertSettings,
  listCertTests,
  saveCertSettings,
  saveCertTest,
  saveCertTests,
  type CertSettings,
  type CertTest,
  type PickedFile,
} from "@/lib/api";
import { useSession } from "@/state/session";
import { colors, font, radius, space } from "@/theme";

const LONG_SIDE = 2000; // 표 사진은 글자가 읽힐 만큼만 줄인다
const SHOW = 30;

async function shrink(a: { uri: string; width: number; height: number }, i: number): Promise<PickedFile> {
  const ctx = ImageManipulator.manipulate(a.uri);
  if (Math.max(a.width, a.height) > LONG_SIDE) ctx.resize(a.width >= a.height ? { width: LONG_SIDE } : { height: LONG_SIDE });
  const out = await (await ctx.renderAsync()).saveAsync({ compress: 0.85, format: SaveFormat.JPEG });
  return { uri: out.uri, name: `cert-${Date.now()}-${i}.jpg`, mimeType: "image/jpeg" };
}

/** 관리자: 선급 시험 준비 켜기/끄기·준비 기준·알림·'웰디의 조선소' 보상 + 시험 종류 표(사진으로 읽기·고치기) */
export default function CertSettingsScreen() {
  const { t } = useTranslation();
  const { user } = useSession();
  const [v, setV] = useState<CertSettings | null>(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    getCertSettings()
      .then(setV)
      .catch((e) => setError(t(certErrorKey(e) as "error_network")));
  }, [t]);

  if (user?.role !== "admin") return <Redirect href="/" />;
  const save = async (next: CertSettings) => {
    setError("");
    setSaved(false);
    try {
      setV(await saveCertSettings(next));
      setSaved(true);
    } catch (e) {
      setError(t(certErrorKey(e) as "error_network"));
    }
  };
  if (!v) return <Screen>{error ? <Text style={styles.err}>{error}</Text> : <ActivityIndicator color={colors.primary} />}</Screen>;
  const set = (k: keyof CertSettings, x: unknown) => setV({ ...v, [k]: x });

  return (
    <Screen>
      <Card>
        <Row label={t("ce_setOn")} value={v.on} onChange={(x) => save({ ...v, on: x })} />
        <Text style={styles.hint}>{t("ce_setOnHint")}</Text>
      </Card>
      {v.on ? (
        <>
          <Card style={{ gap: space.sm }}>
            <Text style={styles.cardTitle}>{t("ce_setReady")}</Text>
            <Num label={t("ce_setRecent")} value={v.recent} onChange={(x) => set("recent", x)} unit={t("ce_photos")} />
            <Num label={t("ce_setReadyPct")} value={v.ready_pct} onChange={(x) => set("ready_pct", x)} unit="%" />
            <Num label={t("ce_setSoonPct")} value={v.soon_pct} onChange={(x) => set("soon_pct", x)} unit="%" />
            <Num label={t("ce_setMin")} value={v.min_photos} onChange={(x) => set("min_photos", x)} unit={t("ce_photos")} />
            <Text style={styles.hint}>{t("ce_setReadyHint")}</Text>
            <Num label={t("ce_setStd")} value={v.std_minutes} onChange={(x) => set("std_minutes", x)} unit={t("at_min")} />
          </Card>
          <Card style={{ gap: space.sm }}>
            <Row label={t("ce_setNotify")} value={v.notify} onChange={(x) => set("notify", x)} />
            <Num label={t("ce_setHelpDays")} value={v.help_days} onChange={(x) => set("help_days", x)} unit={t("at_days")} />
            <Text style={styles.hint}>{t("ce_setHelpHint")}</Text>
          </Card>
          <Card style={{ gap: space.sm }}>
            <Row label={t("ce_setReward", { name: t("gm_title") })} value={v.reward_on} onChange={(x) => set("reward_on", x)} />
            {v.reward_on ? <Num label={t("ce_setRewardSteel")} value={v.reward_steel} onChange={(x) => set("reward_steel", x)} unit={t("gm_steel")} /> : null}
          </Card>
          <AppButton label={t("at_save")} icon="save-outline" onPress={() => save(v)} />
          {saved ? <Body muted>{t("at_saved")}</Body> : null}
          {error ? <Text style={styles.err}>{error}</Text> : null}
          <ListRow icon="ribbon-outline" title={t("ce_title")} desc={t("ce_manageDesc")} onPress={() => router.push("/cert-course")} />
          <TestTable />
        </>
      ) : null}
    </Screen>
  );
}

/** 시험 종류 표: 사진으로 읽기(AI 초안 → 골라 저장) + 목록·고치기·새로 넣기 */
function TestTable() {
  const { t } = useTranslation();
  const [rows, setRows] = useState<CertTest[] | null>(null);
  const [needSql, setNeedSql] = useState(false);
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<Partial<CertTest> | null>(null);
  const [files, setFiles] = useState<PickedFile[]>([]);
  const [draft, setDraft] = useState<CertTest[] | null>(null);
  const [pick, setPick] = useState<string[]>([]);
  const [failed, setFailed] = useState(0);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const load = useCallback(() => {
    listCertTests(true)
      .then((r) => {
        setRows(r.items);
        setNeedSql(!!r.need_sql);
      })
      .catch((e) => setMsg(t(certErrorKey(e) as "error_network")));
  }, [t]);
  useFocusEffect(load);

  const found = useMemo(() => {
    const k = q.trim().toUpperCase();
    return (rows ?? []).filter((x) => !k || `${x.test_no} ${x.code} ${x.process} ${x.material}`.toUpperCase().includes(k)).slice(0, SHOW);
  }, [rows, q]);

  const pickDocs = async () => {
    const r = await DocumentPicker.getDocumentAsync({ type: ["application/pdf", "image/*"], multiple: true, copyToCacheDirectory: true });
    if (r.canceled) return;
    setFiles((f) => [...f, ...r.assets.map((a) => ({ uri: a.uri, name: a.name, mimeType: a.mimeType, file: a.file ?? null }))]);
  };
  const pickPhotos = async (camera: boolean) => {
    setMsg("");
    const perm = camera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return setMsg(t("upload_permissionDenied"));
    const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ["images"], quality: 1, exif: false, allowsMultipleSelection: !camera };
    const r = camera ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
    if (r.canceled) return;
    const got = await Promise.all(r.assets.map((a, i) => shrink(a, i)));
    setFiles((f) => [...f, ...got]);
  };
  const runAi = async () => {
    setBusy(true);
    setMsg("");
    try {
      const r = await extractCertTests(files);
      setDraft(r.rows);
      setPick(r.rows.map((x) => x.test_no));
      setFailed(r.failed_files);
      setFiles([]);
    } catch (e) {
      setMsg(t(certErrorKey(e) as "error_network"));
    } finally {
      setBusy(false);
    }
  };
  const saveDraft = async () => {
    if (!draft) return;
    setBusy(true);
    setMsg("");
    try {
      const r = await saveCertTests(draft.filter((x) => pick.includes(x.test_no)));
      setMsg(t("ce_tblSaved", { n: r.saved, fresh: r.new }));
      setDraft(null);
      load();
    } catch (e) {
      setMsg(t(certErrorKey(e) as "error_network"));
    } finally {
      setBusy(false);
    }
  };

  if (needSql) return <Text style={styles.warn}>{t("ce_needSql")}</Text>;
  return (
    <>
      <SectionTitle>{t("ce_tblTitle")}</SectionTitle>
      <Text style={styles.hint}>{t("ce_tblIntro")}</Text>

      <Card style={{ gap: space.sm }}>
        <Text style={styles.cardTitle}>{t("ce_tblAi")}</Text>
        <Text style={styles.hint}>{t("ce_tblAiHint")}</Text>
        <View style={styles.btnRow}>
          <View style={{ flex: 1 }}>
            <AppButton label={t("upload_takePhoto")} icon="camera-outline" variant="secondary" onPress={() => pickPhotos(true)} disabled={busy} />
          </View>
          <View style={{ flex: 1 }}>
            <AppButton label={t("upload_pickPhoto")} icon="images-outline" variant="secondary" onPress={() => pickPhotos(false)} disabled={busy} />
          </View>
        </View>
        <AppButton label={t("rules_pickFile")} icon="document-attach-outline" variant="secondary" onPress={pickDocs} disabled={busy} />
        {files.map((f, i) => (
          <View key={`${f.uri}-${i}`} style={styles.row}>
            <Ionicons name="image-outline" size={18} color={colors.primary} />
            <Text style={styles.fileName} numberOfLines={1}>{i + 1}. {f.name}</Text>
            <Pressable onPress={() => setFiles(files.filter((_, j) => j !== i))} hitSlop={10} accessibilityLabel={t("rules_removeFile")}>
              <Ionicons name="close-circle" size={20} color={colors.faint} />
            </Pressable>
          </View>
        ))}
        <AppButton label={busy && !draft ? t("rules_aiWorking") : t("ce_tblRead")} icon="sparkles-outline" onPress={runAi} disabled={busy || !files.length} />
        {busy && !draft ? <Text style={styles.hint}>{t("rules_aiWait")}</Text> : null}
      </Card>

      {draft ? (
        <Card style={{ gap: space.sm }}>
          <Text style={styles.cardTitle}>{t("ce_tblDraft", { n: draft.length })}</Text>
          <Text style={styles.hint}>{t("ce_tblDraftHint")}</Text>
          {failed ? <Text style={styles.warn}>{t("ce_tblFailed", { n: failed })}</Text> : null}
          <Pressable onPress={() => setPick(pick.length === draft.length ? [] : draft.map((x) => x.test_no))} hitSlop={8}>
            <Text style={styles.link}>{pick.length === draft.length ? t("ce_none") : t("ce_all")}</Text>
          </Pressable>
          {draft.map((x) => {
            const on = pick.includes(x.test_no);
            return (
              <Pressable
                key={x.test_no}
                onPress={() => setPick(on ? pick.filter((y) => y !== x.test_no) : [...pick, x.test_no])}
                style={styles.draftRow}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
              >
                <Ionicons name={on ? "checkbox" : "square-outline"} size={20} color={on ? colors.primary : colors.faint} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.name}>
                    {testName(x)} {x.exists ? <Text style={styles.small}>({t("ce_tblExists")})</Text> : null}
                  </Text>
                  <Text style={styles.small}>
                    {[x.material, x.process, x.positions.join("+"), x.thickness, x.filler].filter(Boolean).join(" · ")}
                  </Text>
                  {x.q_positions || x.q_thickness ? <Text style={styles.small}>{t("ce_rangeLine", { pos: x.q_positions || "—", th: x.q_thickness || "—" })}</Text> : null}
                </View>
              </Pressable>
            );
          })}
          <AppButton label={t("ce_tblSave", { n: pick.length })} icon="checkmark" onPress={saveDraft} disabled={busy || !pick.length} />
          <AppButton label={t("ce_tblCancel")} variant="secondary" onPress={() => setDraft(null)} disabled={busy} />
        </Card>
      ) : null}
      {msg ? <Text style={styles.hint}>{msg}</Text> : null}

      {editing ? (
        <TestForm
          init={editing}
          onDone={() => {
            setEditing(null);
            load();
          }}
        />
      ) : (
        <AppButton label={t("ce_tblAdd")} icon="add-circle-outline" variant="secondary" onPress={() => setEditing({ product: "plate", joint: "butt" })} />
      )}

      <Card style={{ gap: 2 }}>
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder={t("ce_searchTest")}
          placeholderTextColor={colors.faint}
          style={styles.input}
          autoCapitalize="characters"
          accessibilityLabel={t("ce_searchTest")}
        />
        {!rows ? <ActivityIndicator color={colors.primary} /> : null}
        {rows && !rows.length ? <Text style={styles.hint}>{t("ce_tblEmpty")}</Text> : null}
        {found.map((x) => (
          <Pressable key={x.id} onPress={() => setEditing(x)} style={({ pressed }) => [styles.listRow, pressed && { opacity: 0.6 }]}>
            <Text style={[styles.no, !x.active && { color: colors.faint }]}>{x.test_no}</Text>
            <View style={{ flex: 1 }}>
              <Text style={[styles.code, !x.active && { color: colors.faint }]} numberOfLines={1}>{x.code}</Text>
              <Text style={styles.small}>
                {[x.positions.join("+"), x.std_minutes ? t("ce_minutes", { n: x.std_minutes }) : "", x.active ? "" : t("ce_tblOff")].filter(Boolean).join(" · ")}
              </Text>
            </View>
            <Ionicons name="create-outline" size={18} color={colors.faint} />
          </Pressable>
        ))}
        {rows && rows.length > found.length ? <Text style={styles.small}>{t("ce_tblMore", { n: rows.length - found.length })}</Text> : null}
      </Card>
    </>
  );
}

/** 시험 종류 한 줄 고치기·새로 넣기 */
function TestForm({ init, onDone }: { init: Partial<CertTest>; onDone: () => void }) {
  const { t } = useTranslation();
  const [v, setV] = useState({
    test_no: init.test_no ?? "",
    code: init.code ?? "",
    product: init.product ?? "plate",
    joint: init.joint ?? "butt",
    material: init.material ?? "",
    process: init.process ?? "",
    position: (init.positions ?? []).join("/"),
    thickness: init.thickness ?? "",
    diameter: init.diameter ?? "",
    filler: init.filler ?? "",
    q_positions: init.q_positions ?? "",
    q_thickness: init.q_thickness ?? "",
    std: init.std_minutes ? String(init.std_minutes) : "",
    active: init.active ?? true,
  });
  const [msg, setMsg] = useState("");
  const [sure, setSure] = useState(false);
  const set = (k: keyof typeof v, x: unknown) => setV({ ...v, [k]: x });

  const save = async () => {
    setMsg("");
    try {
      await saveCertTest({
        ...(init.id ? { id: init.id } : {}),
        test_no: v.test_no,
        code: v.code,
        product: v.product,
        joint: v.joint,
        auto: init.auto,
        material: v.material,
        process: v.process,
        position: v.position,
        thickness: v.thickness,
        diameter: v.diameter,
        filler: v.filler,
        q_joint: init.q_joint,
        q_filler: init.q_filler,
        q_diameter: init.q_diameter,
        q_positions: v.q_positions,
        q_thickness: v.q_thickness,
        std_minutes: Number(v.std) || null,
        active: v.active,
        sort: init.sort,
      });
      onDone();
    } catch (e) {
      setMsg(t(certErrorKey(e) as "error_network"));
    }
  };
  const remove = async () => {
    if (!sure) return setSure(true);
    try {
      const r = await deleteCertTest(init.id!);
      if (!r.deleted) setMsg(t("ce_tblTurnedOff"));
      onDone();
    } catch (e) {
      setMsg(t(certErrorKey(e) as "error_network"));
    }
  };

  return (
    <Card style={{ gap: space.sm }}>
      <Text style={styles.cardTitle}>{init.id ? testName(init as CertTest) : t("ce_tblAdd")}</Text>
      <Field label={t("ce_f_no")} value={v.test_no} onChangeText={(x) => set("test_no", x.toUpperCase())} placeholder="SB01" autoCapitalize="characters" />
      <Field label={t("ce_f_code")} value={v.code} onChangeText={(x) => set("code", x)} placeholder="CS-FC-2G/3G" autoCapitalize="characters" />
      <Chips
        options={[
          { value: "plate", label: t("work_plate") },
          { value: "pipe", label: t("work_pipe") },
        ]}
        value={v.product}
        onChange={(x) => set("product", x)}
      />
      <Chips
        options={[
          { value: "butt", label: t("ce_joint_butt") },
          { value: "fillet", label: t("ce_joint_fillet") },
        ]}
        value={v.joint}
        onChange={(x) => set("joint", x)}
      />
      <Field label={t("ce_c_material")} value={v.material} onChangeText={(x) => set("material", x)} placeholder="CS" autoCapitalize="characters" />
      <Field label={t("ce_c_process")} value={v.process} onChangeText={(x) => set("process", x)} placeholder="FCAW" autoCapitalize="characters" />
      <Field label={t("ce_c_position")} value={v.position} onChangeText={(x) => set("position", x)} placeholder="2G/3G" autoCapitalize="characters" />
      <Field label={t("ce_c_thickness")} value={v.thickness} onChangeText={(x) => set("thickness", x)} placeholder={t("ce_f_thicknessEx")} />
      {v.product === "pipe" ? <Field label={t("ce_f_diameter")} value={v.diameter} onChangeText={(x) => set("diameter", x)} /> : null}
      <Field label={t("ce_c_filler")} value={v.filler} onChangeText={(x) => set("filler", x)} />
      <Field label={t("ce_f_qPos")} value={v.q_positions} onChangeText={(x) => set("q_positions", x)} placeholder="1G~3G, 1F~3F" />
      <Field label={t("ce_f_qTh")} value={v.q_thickness} onChangeText={(x) => set("q_thickness", x)} placeholder={t("ce_f_qThEx")} />
      <Field label={t("ce_std")} value={v.std} onChangeText={(x) => set("std", x.replace(/\D/g, "").slice(0, 3))} keyboardType="number-pad" placeholder="90" />
      <Row label={t("ce_f_active")} value={v.active} onChange={(x) => set("active", x)} />
      <AppButton label={t("at_save")} icon="checkmark" onPress={save} />
      <AppButton label={t("ce_tblCancel")} variant="secondary" onPress={onDone} />
      {msg ? <Text style={styles.err}>{msg}</Text> : null}
      {init.id ? (
        <DangerZone>
          <Text style={styles.hint}>{t("ce_tblDeleteHint")}</Text>
          <AppButton label={t(sure ? "ce_deleteSure" : "ce_tblDelete")} variant="danger" icon="trash-outline" onPress={remove} />
        </DangerZone>
      ) : null}
    </Card>
  );
}

function Row({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={styles.setRow}>
      <Text style={styles.label}>{label}</Text>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: colors.primary, false: colors.border }} />
    </View>
  );
}

function Num({ label, value, onChange, unit }: { label: string; value: number; onChange: (v: number) => void; unit: string }) {
  return (
    <View style={styles.setRow}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        value={String(value)}
        onChangeText={(x) => onChange(Number(x.replace(/\D/g, "")) || 0)}
        keyboardType="number-pad"
        style={styles.num}
        accessibilityLabel={label}
      />
      <Text style={styles.unit}>{unit}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  setRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md, paddingVertical: 6 },
  row: { flexDirection: "row", alignItems: "center", gap: space.sm },
  btnRow: { flexDirection: "row", gap: space.sm },
  label: { color: colors.text, fontSize: font.body, flex: 1 },
  cardTitle: { color: colors.text, fontSize: font.body, fontWeight: "800" },
  hint: { color: colors.muted, fontSize: font.min, lineHeight: 18 },
  small: { color: colors.muted, fontSize: font.min, lineHeight: 18 },
  warn: { color: colors.warning, fontSize: font.sub },
  err: { color: colors.danger, fontSize: font.sub },
  link: { color: colors.primaryText, fontSize: font.sub, fontWeight: "700" },
  name: { color: colors.text, fontSize: font.body, fontWeight: "700" },
  fileName: { flex: 1, color: colors.text, fontSize: font.sub },
  draftRow: { flexDirection: "row", alignItems: "flex-start", gap: space.sm, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: colors.border },
  listRow: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.border },
  no: { color: colors.text, fontSize: font.body, fontWeight: "800", width: 56 },
  code: { color: colors.text, fontSize: font.sub, fontWeight: "600" },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, paddingHorizontal: space.md, paddingVertical: 10, color: colors.text, fontSize: font.body, marginBottom: space.sm },
  num: { width: 76, borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, paddingVertical: 6, textAlign: "center", color: colors.text, fontSize: font.body },
  unit: { color: colors.muted, fontSize: font.sub, width: 40 },
});
