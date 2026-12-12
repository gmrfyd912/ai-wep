import Ionicons from "@expo/vector-icons/Ionicons";
import * as DocumentPicker from "expo-document-picker";
import { Image } from "expo-image";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Switch, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { Spot } from "@/components/Guide";
import { pickSafetyPhotos } from "@/components/Safety";
import { AppButton, Body, Card, Chips, ErrorRetry, Field, Label, LoadingView, Screen } from "@/components/ui";
import { localText, parseLocal } from "@/lib/assess";
import { getNotice, getNotices, noticeErrorKey, saveNotice, type CourseName, type NoticeScope, type PickedFile } from "@/lib/api";
import { useRoleGuide } from "@/lib/guide";
import { useSession } from "@/state/session";
import { colors, font, radius, space } from "@/theme";

const MAX_PHOTOS = 5;

/** 공지 쓰기·고치기. 한국어로 쓰면 8개 언어로 자동 번역돼요. 교사는 맡은 반에만. */
export default function NoticeEdit() {
  const { t } = useTranslation();
  const { user } = useSession();
  const { id, title: preTitle, body: preBody } = useLocalSearchParams<{ id?: string; title?: string; body?: string }>();  // title·body: 문의하기에서 [공지로 만들기]
  const editId = typeof id === "string" && id ? id : "";
  const staff = user?.role === "admin" || user?.role === "staff";
  const [courses, setCourses] = useState<CourseName[] | null>(null);
  const [scope, setScope] = useState<NoticeScope>(staff ? "all" : "courses");
  const [cids, setCids] = useState<string[]>([]);
  const [title, setTitle] = useState(typeof preTitle === "string" ? preTitle : "");
  const [body, setBody] = useState(typeof preBody === "string" ? preBody : "");
  const [pinned, setPinned] = useState(false);
  const [important, setImportant] = useState(false);
  const [later, setLater] = useState(false);
  const [when, setWhen] = useState(() => {
    const d = new Date(Date.now() + 3600000);
    d.setMinutes(0);
    return localText(d);
  });
  const [ends, setEnds] = useState("");
  const [published, setPublished] = useState(false);
  const [keep, setKeep] = useState<{ path: string; url: string }[]>([]);
  const [keepFile, setKeepFile] = useState<string | null>(null);
  const [photos, setPhotos] = useState<PickedFile[]>([]);
  const [file, setFile] = useState<PickedFile | null>(null);
  const [err, setErr] = useState("");
  const [loadErr, setLoadErr] = useState("");
  useRoleGuide("noticeEdit", !!courses);

  useEffect(() => {
    getNotices()
      .then((r) => {
        setCourses(r.courses);
        if (!editId && !staff && r.courses.length === 1) setCids([r.courses[0].id]);
      })
      .catch((e) => setLoadErr(t(noticeErrorKey(e) as "error_network")));
    if (!editId) return;
    getNotice(editId)
      .then((n) => {
        setScope(n.scope);
        setCids(n.course_ids);
        setTitle(n.title);
        setBody(n.body);
        setPinned(n.pinned);
        setImportant(n.important);
        setEnds(n.ends_on ?? "");
        setPublished(n.published);
        if (!n.published) {
          setLater(true);
          setWhen(localText(new Date(n.publish_at)));
        }
        setKeep(n.photo_paths.map((p, i) => ({ path: p, url: n.photo_urls[i] ?? "" })));
        setKeepFile(n.file?.name ?? null);
      })
      .catch((e) => setLoadErr(t(noticeErrorKey(e) as "error_network")));
  }, [editId, staff, t]);

  if (loadErr && !courses) return <ErrorRetry text={loadErr} />;
  if (!courses) return <LoadingView />;

  const room = MAX_PHOTOS - keep.length - photos.length;
  const addPhotos = async (camera: boolean) => {
    const r = await pickSafetyPhotos(camera, "notice", room);
    if (r === "denied") return setErr(t("upload_permissionDenied"));
    if (r) setPhotos([...photos, ...r].slice(0, MAX_PHOTOS - keep.length));
  };
  const pickPdf = async () => {
    const r = await DocumentPicker.getDocumentAsync({ type: ["application/pdf"], copyToCacheDirectory: true });
    if (r.canceled || !r.assets[0]) return;
    const a = r.assets[0];
    setFile({ uri: a.uri, name: a.name, mimeType: a.mimeType ?? "application/pdf", file: a.file ?? null });
  };
  const toggleCourse = (c: string) => setCids(cids.includes(c) ? cids.filter((x) => x !== c) : [...cids, c]);

  const save = async () => {
    setErr("");
    if (!title.trim()) return setErr(t("nb_err_title_required"));
    if (scope === "courses" && !cids.length) return setErr(t("nb_err_pick_course"));
    let publishAt = "";
    if (later && !published) {
      const at = parseLocal(when);
      if (!at) return setErr(t("nb_err_bad_time"));
      publishAt = at.toISOString();
    }
    if (ends && !/^\d{4}-\d{2}-\d{2}$/.test(ends.trim())) return setErr(t("nb_err_bad_day"));
    try {
      const n = await saveNotice(
        { scope, course_ids: scope === "courses" ? cids : [], title: title.trim(), body: body.trim(), pinned, important, publish_at: publishAt, ends_on: ends.trim() },
        photos,
        file,
        editId ? { id: editId, keep: keep.map((k) => k.path), keepFile: !!keepFile } : undefined,
      );
      router.replace({ pathname: "/notice", params: { id: n.id } });
    } catch (e) {
      setErr(t(noticeErrorKey(e) as "error_network"));
    }
  };

  const scopes: { value: NoticeScope; label: string }[] = staff
    ? (["all", "students", "staff", "courses"] as NoticeScope[]).map((s) => ({ value: s, label: t(`nb_scope_${s}`) }))
    : [{ value: "courses", label: t("nb_scope_courses") }];

  return (
    <Screen footer={<AppButton label={editId ? t("nb_saveEdit") : later ? t("nb_saveLater") : t("nb_post")} icon="send-outline" onPress={save} />}>
      <Spot id="nb.to">
        <Card style={{ gap: space.sm }}>
          <Label>{t("nb_to")}</Label>
          {staff ? <Chips options={scopes} value={scope} onChange={setScope} /> : null}
          {scope === "courses" ? (
            <>
              <Chips options={courses.map((c) => ({ value: c.id, label: c.name }))} value={cids} onChange={toggleCourse} />
              {!courses.length ? <Body muted>{t("nb_noCourse")}</Body> : null}
            </>
          ) : null}
        </Card>
      </Spot>
      <Card style={{ gap: space.sm }}>
        <Field label={t("nb_fTitle")} value={title} onChangeText={setTitle} placeholder={t("nb_fTitleEx")} maxLength={200} />
        <Field label={t("nb_fBody")} value={body} onChangeText={setBody} placeholder={t("nb_fBodyEx")} multiline style={styles.bodyInput} maxLength={5000} />
        <Text style={styles.hint}>{t("nb_translateHint")}</Text>
      </Card>
      <Spot id="nb.options">
        <Card style={{ gap: space.xs }}>
          <Row label={t("nb_fImportant")} value={important} onChange={setImportant} />
          <Text style={styles.hint}>{t("nb_fImportantHint")}</Text>
          <Row label={t("nb_fPinned")} value={pinned} onChange={setPinned} />
          {!published ? <Row label={t("nb_fLater")} value={later} onChange={setLater} /> : null}
          {later && !published ? <Field label={t("nb_fWhen")} value={when} onChangeText={setWhen} placeholder="2026-12-20 09:00" /> : null}
          <Field label={t("nb_fEnds")} value={ends} onChangeText={setEnds} placeholder={t("nb_fEndsEx")} />
        </Card>
      </Spot>
      <Card style={{ gap: space.sm }}>
        <Label>{t("nb_fPhotos", { n: MAX_PHOTOS })}</Label>
        <View style={styles.thumbs}>
          {keep.map((k) => (
            <Thumb key={k.path} uri={k.url} onRemove={() => setKeep(keep.filter((x) => x.path !== k.path))} />
          ))}
          {photos.map((p) => (
            <Thumb key={p.uri} uri={p.uri} onRemove={() => setPhotos(photos.filter((x) => x.uri !== p.uri))} />
          ))}
        </View>
        {room > 0 ? (
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <AppButton label={t("nb_camera")} icon="camera-outline" variant="secondary" onPress={() => addPhotos(true)} />
            </View>
            <View style={{ flex: 1 }}>
              <AppButton label={t("nb_album")} icon="images-outline" variant="secondary" onPress={() => addPhotos(false)} />
            </View>
          </View>
        ) : null}
        <Label>{t("nb_fFile")}</Label>
        {file || keepFile ? (
          <View style={styles.fileRow}>
            <Ionicons name="document-attach-outline" size={20} color={colors.primary} />
            <Text style={styles.fileName} numberOfLines={1}>
              {file?.name ?? keepFile}
            </Text>
            <Pressable
              onPress={() => {
                setFile(null);
                setKeepFile(null);
              }}
              hitSlop={10}
              accessibilityLabel={t("nb_remove")}
            >
              <Ionicons name="close-circle" size={22} color={colors.danger} />
            </Pressable>
          </View>
        ) : (
          <AppButton label={t("nb_pickPdf")} icon="document-outline" variant="secondary" onPress={pickPdf} />
        )}
      </Card>
      {err ? <Text style={{ color: colors.danger }}>{err}</Text> : null}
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

function Thumb({ uri, onRemove }: { uri: string; onRemove: () => void }) {
  const { t } = useTranslation();
  return (
    <View style={styles.thumb}>
      <Image source={{ uri }} style={{ width: "100%", height: "100%" }} contentFit="cover" />
      <Pressable onPress={onRemove} style={styles.x} hitSlop={8} accessibilityLabel={t("nb_remove")}>
        <Ionicons name="close-circle" size={22} color={colors.danger} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  bodyInput: { minHeight: 140, textAlignVertical: "top" },
  hint: { color: colors.muted, fontSize: font.min, lineHeight: 18 },
  switchRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md, paddingVertical: 4 },
  label: { color: colors.text, fontSize: font.body, flex: 1 },
  row: { flexDirection: "row", gap: space.sm },
  thumbs: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  thumb: { width: 72, height: 72, borderRadius: radius.sm, overflow: "hidden", backgroundColor: colors.cardAlt },
  x: { position: "absolute", top: 2, right: 2, backgroundColor: colors.card, borderRadius: 11 },
  fileRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  fileName: { flex: 1, color: colors.text, fontSize: font.body },
});
