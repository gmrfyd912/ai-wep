import Ionicons from "@expo/vector-icons/Ionicons";
import { Image } from "expo-image";
import { useState } from "react";
import { Linking, Modal, Pressable, ScrollView, Share, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";

import { Avatar } from "@/components/Avatar";
import { ScoreSpark } from "@/components/ScoreSpark";
import { AppButton, Card, SectionTitle } from "@/components/ui";
import { API_URL, getPfLink, pfErrorKey, savePfNote, savePfPicks, savePfVerify, type PfData, type PfShot } from "@/lib/api";
import { colors, font, radius, scoreColor, space } from "@/theme";

const PICKS = 4;
const num = (v: number | null | undefined) => (v == null ? "-" : String(Math.round(v * 10) / 10));

export function kindLabel(t: (k: string) => string, x: { work_type: string; process: string; position: string }) {
  return [x.work_type === "pipe" ? t("pf_pipe") : t("pf_plate"), x.process, x.position].filter(Boolean).join(" ");
}

/** 수료 포트폴리오 한 장 미리 보기 + PDF·대표 사진 바꾸기·교사 추천·확인 링크 (교육생 본인과 교사 화면이 같이 쓴다) */
export function PortfolioBody({
  d,
  student,
  canPick,
  canEditNote,
  draft = "",
  onChange,
}: {
  d: PfData;
  student: boolean;
  canPick: boolean;
  canEditNote: boolean;
  draft?: string;
  onChange: () => void;
}) {
  const { t } = useTranslation();
  const [err, setErr] = useState("");
  const [picking, setPicking] = useState(false);
  const cid = d.course.id;
  const uid = d.student.id;

  const pdf = async (lang: "ko" | "en") => {
    setErr("");
    try {
      const l = await getPfLink(cid, { uid, lang });
      await Linking.openURL(`${API_URL}${l.path}`);
      if (!d.verify.issued_at) setTimeout(onChange, 1500); // 처음 만들면 확인 링크가 생김
    } catch (e) {
      setErr(t(pfErrorKey(e) as "error_network"));
    }
  };

  return (
    <>
      <Card style={{ gap: space.sm }}>
        <View style={styles.row}>
          <Avatar url={d.student.avatar_url} name={d.student.name} size={56} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={styles.title}>{d.student.name}</Text>
            <Text style={styles.sub}>{d.course.name}</Text>
            <Text style={styles.sub}>{d.period.from ? t("pf_period", { from: d.period.from, to: d.period.to }) : t("pf_noPeriod")}</Text>
            {d.org ? <Text style={styles.sub}>{d.org}</Text> : null}
          </View>
        </View>
        <View style={styles.btns}>
          <View style={{ flex: 1 }}>
            <AppButton label={t("pf_pdfKo")} icon="document-text-outline" onPress={() => pdf("ko")} />
          </View>
          <View style={{ flex: 1 }}>
            <AppButton label={t("pf_pdfEn")} icon="globe-outline" variant="secondary" onPress={() => pdf("en")} />
          </View>
        </View>
        <Text style={styles.hint}>{t("pf_pdfHint")}</Text>
        {err ? <Text style={styles.err}>{err}</Text> : null}
      </Card>

      <SectionTitle>{t("pf_skills")}</SectionTitle>
      <Card style={{ gap: 6 }}>
        {d.skills.length ? (
          d.skills.map((x) => (
            <View key={`${x.work_type}${x.process}${x.position}`} style={styles.row}>
              <Text style={[styles.name, { flex: 1 }]}>{kindLabel(t, x)}</Text>
              <Text style={styles.sub}>{t("pf_times", { n: x.n })}</Text>
              <Text style={[styles.score, { color: scoreColor(x.best) }]}>{num(x.best)}</Text>
              {x.pass_rate != null ? <Text style={styles.pill}>{t("pf_passRate", { n: x.pass_rate })}</Text> : null}
            </View>
          ))
        ) : (
          <Text style={styles.sub}>{t("pf_noPhotos")}</Text>
        )}
        {d.skills.length ? <Text style={styles.hint}>{t("pf_skillsHint")}</Text> : null}
      </Card>

      <SectionTitle>{t("pf_quals")}</SectionTitle>
      <Card style={{ gap: 6 }}>
        {d.quals.length ? (
          d.quals.map((q) => (
            <View key={`${q.test_no}${q.passed_on}`} style={{ gap: 2 }}>
              <View style={styles.row}>
                <Ionicons name="ribbon" size={18} color={colors.success} />
                <Text style={[styles.name, { flex: 1 }]}>{`${q.test_no} ${q.code}`.trim()}</Text>
                <Text style={styles.sub}>{q.passed_on}</Text>
              </View>
              {q.q_positions || q.q_thickness ? <Text style={styles.sub}>{[q.q_positions, q.q_thickness].filter(Boolean).join(" · ")}</Text> : null}
            </View>
          ))
        ) : (
          <Text style={styles.sub}>{t("pf_noQuals")}</Text>
        )}
      </Card>

      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          <SectionTitle>{t("pf_works")}</SectionTitle>
        </View>
        {canPick && d.candidates.length ? (
          <Pressable onPress={() => setPicking(true)} style={styles.link} accessibilityRole="button">
            <Ionicons name="swap-horizontal" size={16} color={colors.primary} />
            <Text style={styles.linkText}>{t("pf_change")}</Text>
          </Pressable>
        ) : null}
      </View>
      {d.picks.length ? (
        <View style={styles.grid}>
          {d.picks.map((x) => (
            <Shot key={x.id} x={x} />
          ))}
        </View>
      ) : (
        <Text style={styles.sub}>{t("pf_noPhotos")}</Text>
      )}
      {d.picks.length ? <Text style={styles.hint}>{d.picked_by_hand ? t("pf_pickedHand") : t("pf_pickedAuto")}</Text> : null}

      <SectionTitle>{t("pf_trend")}</SectionTitle>
      <Card style={{ gap: 6 }}>
        {d.photos.n ? (
          <>
            <Text style={styles.sub}>{t("pf_total", { n: d.photos.n, avg: num(d.photos.avg), best: num(d.photos.best) })}</Text>
            {d.photos.n >= 6 ? <Text style={styles.name}>{t("pf_growth", { a: num(d.photos.first_avg), b: num(d.photos.last_avg) })}</Text> : null}
            <ScoreSpark scores={d.photos.trend.filter((w) => w.avg != null).map((w) => w.avg as number)} />
          </>
        ) : (
          <Text style={styles.sub}>{t("pf_noPhotos")}</Text>
        )}
      </Card>

      <SectionTitle>{t("pf_evals")}</SectionTitle>
      <Card style={{ gap: 6 }}>
        {d.theory.map((x, i) => (
          <EvalRow key={`t${i}`} kind={t("pf_theory")} name={x.title} date={x.date} score={x.score} />
        ))}
        {d.practice.map((x, i) => (
          <EvalRow key={`p${i}`} kind={t("pf_practice")} name={`${x.title} ${x.kind}`.trim()} date={x.date} score={x.score} />
        ))}
        {d.attendance?.rate != null ? (
          <View style={styles.row}>
            <Text style={styles.kind}>{t("pf_attend")}</Text>
            <Text style={[styles.sub, { flex: 1 }]}>{t("pf_attendLine", { r: d.attendance.rate, d: d.attendance.days, a: d.attendance.counts.absent ?? 0 })}</Text>
          </View>
        ) : null}
        {!d.theory.length && !d.practice.length && d.attendance?.rate == null ? <Text style={styles.sub}>{t("pf_noEvals")}</Text> : null}
      </Card>

      <SectionTitle>{t("pf_note")}</SectionTitle>
      {canEditNote ? (
        <NoteEditor cid={cid} uid={uid} note={d.note} draft={draft} onSaved={onChange} />
      ) : (
        <Card style={{ gap: 4 }}>
          {d.note.status === "confirmed" ? <Text style={styles.body}>{d.note.text}</Text> : <Text style={styles.sub}>{t("pf_noteWaiting")}</Text>}
        </Card>
      )}

      {student && d.verify.enabled ? <VerifyCard d={d} onChange={onChange} /> : null}

      {picking ? <PickModal d={d} onClose={() => setPicking(false)} onSaved={() => (setPicking(false), onChange())} /> : null}
    </>
  );
}

function EvalRow({ kind, name, date, score }: { kind: string; name: string; date: string; score: number | null }) {
  return (
    <View style={styles.row}>
      <Text style={styles.kind}>{kind}</Text>
      <View style={{ flex: 1 }}>
        <Text style={styles.name} numberOfLines={1}>{name}</Text>
        <Text style={styles.hint}>{date}</Text>
      </View>
      <Text style={[styles.score, { color: scoreColor(score) }]}>{num(score)}</Text>
    </View>
  );
}

function Shot({ x, on, onPress }: { x: PfShot; on?: boolean; onPress?: () => void }) {
  const { t } = useTranslation();
  const body = (
    <View style={[styles.shot, on && styles.shotOn]}>
      {x.url ? <Image source={{ uri: x.url }} style={styles.img} contentFit="cover" transition={120} /> : <View style={[styles.img, { backgroundColor: colors.cardAlt }]} />}
      <Text style={styles.cap} numberOfLines={1}>{`${kindLabel(t, x)} · ${num(x.score)}`}</Text>
      <Text style={styles.hint}>{x.day}</Text>
      {on ? <Ionicons name="checkmark-circle" size={24} color={colors.primary} style={styles.check} /> : null}
    </View>
  );
  return onPress ? (
    <Pressable onPress={onPress} style={styles.cell} accessibilityRole="checkbox" accessibilityState={{ checked: !!on }}>
      {body}
    </Pressable>
  ) : (
    <View style={styles.cell}>{body}</View>
  );
}

function PickModal({ d, onClose, onSaved }: { d: PfData; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const [sel, setSel] = useState<string[]>(d.picks.map((x) => x.id));
  const [err, setErr] = useState("");
  const toggle = (id: string) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : s.length >= PICKS ? s : [...s, id]));
  const save = async (ids: string[]) => {
    setErr("");
    try {
      await savePfPicks(d.course.id, d.student.id, ids);
      onSaved();
    } catch (e) {
      setErr(t(pfErrorKey(e) as "error_network"));
    }
  };
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <View style={styles.modal}>
        <View style={styles.row}>
          <Text style={[styles.title, { flex: 1 }]}>{t("pf_pickTitle", { n: sel.length, max: PICKS })}</Text>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel={t("common_close")}>
            <Ionicons name="close" size={26} color={colors.text} />
          </Pressable>
        </View>
        <Text style={styles.hint}>{t("pf_pickHint")}</Text>
        <ScrollView contentContainerStyle={styles.grid}>
          {d.candidates.map((x) => (
            <Shot key={x.id} x={x} on={sel.includes(x.id)} onPress={() => toggle(x.id)} />
          ))}
        </ScrollView>
        {err ? <Text style={styles.err}>{err}</Text> : null}
        <View style={styles.btns}>
          <View style={{ flex: 1 }}>
            <AppButton label={t("pf_pickAuto")} icon="sparkles-outline" variant="secondary" onPress={() => save([])} />
          </View>
          <View style={{ flex: 1 }}>
            <AppButton label={t("pf_save")} icon="checkmark" onPress={() => save(sel)} disabled={!sel.length} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

function NoteEditor({ cid, uid, note, draft, onSaved }: { cid: string; uid: string; note: PfData["note"]; draft: string; onSaved: () => void }) {
  const { t } = useTranslation();
  const [text, setText] = useState(note.text);
  const [en, setEn] = useState(note.en);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const confirmed = note.status === "confirmed";
  const save = async (confirm: boolean | null) => {
    setErr("");
    setMsg("");
    try {
      const n = await savePfNote(cid, uid, { note: text, note_en: en, confirm });
      setText(n.text);
      setEn(n.en);
      setMsg(confirm === true ? t("pf_noteConfirmed") : t("pf_noteSaved"));
      onSaved();
    } catch (e) {
      setErr(t(pfErrorKey(e) as "error_network"));
    }
  };
  return (
    <Card style={{ gap: space.sm }}>
      <View style={styles.row}>
        <Text style={[styles.name, { flex: 1 }]}>{confirmed ? t("pf_noteStatusOk") : t("pf_noteStatusNo")}</Text>
        {draft && !text.trim() ? (
          <Pressable onPress={() => setText(draft)} style={styles.link} accessibilityRole="button">
            <Ionicons name="download-outline" size={16} color={colors.primary} />
            <Text style={styles.linkText}>{t("pf_noteDraft")}</Text>
          </Pressable>
        ) : null}
      </View>
      <TextInput
        value={text}
        onChangeText={setText}
        multiline
        maxLength={600}
        placeholder={t("pf_notePlaceholder")}
        placeholderTextColor={colors.faint}
        style={styles.input}
        accessibilityLabel={t("pf_note")}
      />
      {confirmed || en ? (
        <>
          <Text style={styles.hint}>{t("pf_noteEn")}</Text>
          <TextInput value={en} onChangeText={setEn} multiline maxLength={1200} style={styles.input} accessibilityLabel={t("pf_noteEn")} />
        </>
      ) : null}
      <Text style={styles.hint}>{t("pf_noteHint")}</Text>
      <View style={styles.btns}>
        <View style={{ flex: 1 }}>
          <AppButton label={t("pf_save")} icon="save-outline" variant="secondary" onPress={() => save(null)} />
        </View>
        <View style={{ flex: 1 }}>
          {confirmed ? (
            <AppButton label={t("pf_noteUnconfirm")} icon="arrow-undo-outline" variant="secondary" onPress={() => save(false)} />
          ) : (
            <AppButton label={t("pf_noteConfirm")} icon="checkmark-done-outline" onPress={() => save(true)} disabled={!text.trim()} />
          )}
        </View>
      </View>
      {msg ? <Text style={styles.ok}>{msg}</Text> : null}
      {err ? <Text style={styles.err}>{err}</Text> : null}
    </Card>
  );
}

function VerifyCard({ d, onChange }: { d: PfData; onChange: () => void }) {
  const { t } = useTranslation();
  const [err, setErr] = useState("");
  const url = d.verify.path ? `${API_URL}${d.verify.path}` : "";
  const set = async (on: boolean) => {
    setErr("");
    try {
      await savePfVerify(d.course.id, d.student.id, !on);
      onChange();
    } catch (e) {
      setErr(t(pfErrorKey(e) as "error_network"));
    }
  };
  return (
    <Card style={{ gap: space.sm }}>
      <View style={styles.row}>
        <Ionicons name="qr-code-outline" size={20} color={colors.primary} />
        <Text style={[styles.name, { flex: 1 }]}>{t("pf_verify")}</Text>
        <Switch value={!d.verify.off} onValueChange={set} trackColor={{ true: colors.primary, false: colors.border }} />
      </View>
      <Text style={styles.hint}>{d.verify.off ? t("pf_verifyOff") : d.verify.issued_at ? t("pf_verifyHint") : t("pf_verifyFirst")}</Text>
      {url ? <AppButton label={t("pf_verifyShare")} icon="share-social-outline" variant="secondary" onPress={() => Share.share({ message: url }).catch(() => {})} /> : null}
      {err ? <Text style={styles.err}>{err}</Text> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: space.sm },
  btns: { flexDirection: "row", gap: space.sm },
  title: { color: colors.text, fontSize: font.title, fontWeight: "800" },
  name: { color: colors.text, fontSize: font.body, fontWeight: "700" },
  body: { color: colors.text, fontSize: font.body, lineHeight: 23 },
  sub: { color: colors.muted, fontSize: font.sub, lineHeight: 20 },
  hint: { color: colors.muted, fontSize: font.min, lineHeight: 18 },
  err: { color: colors.danger, fontSize: font.sub, fontWeight: "700" },
  ok: { color: colors.success, fontSize: font.sub, fontWeight: "700" },
  score: { fontSize: font.body, fontWeight: "900", minWidth: 34, textAlign: "right" },
  kind: { color: colors.muted, fontSize: font.min, fontWeight: "800", width: 44 },
  pill: { color: colors.success, backgroundColor: colors.successDim, fontSize: 12, fontWeight: "800", borderRadius: 9, paddingHorizontal: 7, paddingVertical: 2, overflow: "hidden" },
  link: { flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 4 },
  linkText: { color: colors.primary, fontSize: font.sub, fontWeight: "800" },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  cell: { width: "48%" },
  shot: { gap: 2, padding: 6, borderRadius: radius.md, backgroundColor: colors.card, borderWidth: 2, borderColor: colors.border },
  shotOn: { borderColor: colors.primary },
  img: { width: "100%", aspectRatio: 4 / 3, borderRadius: radius.sm },
  cap: { color: colors.text, fontSize: font.min, fontWeight: "700" },
  check: { position: "absolute", top: 8, right: 8 },
  modal: { flex: 1, padding: space.md, paddingTop: space.xl + 16, gap: space.sm, backgroundColor: colors.bg },
  input: { minHeight: 90, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: space.sm, color: colors.text, fontSize: font.body, textAlignVertical: "top" },
});
