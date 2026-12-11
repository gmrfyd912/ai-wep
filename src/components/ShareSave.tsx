import Ionicons from "@expo/vector-icons/Ionicons";
import { useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { makeDocPdf, type DocSpec } from "@/lib/api";
import { saveFile, shareFile, type ShareFile } from "@/lib/fileShare";
import { radius, space, usePalette } from "@/theme";

/** 만든 파일은 9분 동안 다시 쓴다 (서버 링크가 10분) */
const REUSE_MS = 9 * 60 * 1000;

type Busy = "share" | "save" | null;

/**
 * 결과물 [공유] [저장] 단추 한 줄 (박사 요청 2026-12-11: 결과물이 나오는 곳마다).
 * - make: 누를 때 파일을 만든다 (화면 내용 → PDF, 또는 서버가 만든 PDF·엑셀 링크).
 * - doc:  화면 내용(DocSpec)을 주면 서버가 PDF 로 만든다. make 대신 쓴다.
 * 공유 = 카카오톡·메일 등 다른 앱으로, 저장 = 휴대폰(PC) 폴더에 파일로.
 */
export function ShareSave({
  make,
  doc,
  label,
  fmt = "PDF",
  cacheKey,
  compact,
}: {
  make?: () => Promise<ShareFile>;
  doc?: () => DocSpec | Promise<DocSpec>;
  /** 단추 위 작은 이름 (예: "수업 요약"). 없으면 단추만 */
  label?: string;
  /** 단추 글자 옆 형식 (PDF·엑셀·ZIP) */
  fmt?: string;
  /** 내용이 바뀌면 다른 값을 주어 새로 만들게 */
  cacheKey?: string;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const c = usePalette();
  const [busy, setBusy] = useState<Busy>(null);
  const [again, setAgain] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const made = useRef<{ at: number; key?: string; file: ShareFile } | null>(null);

  const getFile = async () => {
    const m = made.current;
    if (m && m.key === cacheKey && Date.now() - m.at < REUSE_MS) return m.file;
    let file: ShareFile;
    if (make) file = await make();
    else if (doc) {
      const r = await makeDocPdf(await doc());
      file = { path: r.path, name: r.name };
    } else throw new Error("no source");
    made.current = { at: Date.now(), key: cacheKey, file };
    return file;
  };

  const run = async (what: "share" | "save") => {
    if (busy) return;
    setMsg(null);
    setBusy(what);
    try {
      const f = await getFile();
      if (what === "share") {
        const r = await shareFile(f, `${cacheKey ?? ""}|${f.path}`);
        setAgain(r === "needTap");
        if (r === "needTap") setMsg({ ok: true, text: t("sh_tapAgain") });
      } else {
        const r = await saveFile(f);
        if (r) setMsg({ ok: true, text: r.folder ? t("sh_savedIn", { folder: r.folder, name: f.name }) : t("sh_saved", { name: f.name }) });
      }
    } catch {
      made.current = null;
      setMsg({ ok: false, text: t("sh_fail") });
    } finally {
      setBusy(null);
    }
  };

  const btn = (what: "share" | "save") => {
    const share = what === "share";
    const text = share ? (again ? t("sh_shareAgain") : t("sh_share")) : t("sh_save");
    return (
      <Pressable
        key={what}
        onPress={() => run(what)}
        disabled={!!busy}
        accessibilityRole="button"
        accessibilityLabel={`${label ? `${label} ` : ""}${fmt} ${text}`}
        style={({ pressed }) => [
          styles.btn,
          { borderColor: share ? c.primary : c.border, backgroundColor: share ? c.primary : c.card },
          (pressed || (busy && busy !== what)) && { opacity: 0.65 },
        ]}
      >
        {busy === what ? (
          <ActivityIndicator size="small" color={share ? c.onPrimary : c.primary} />
        ) : (
          <Ionicons name={share ? "share-social-outline" : "download-outline"} size={17} color={share ? c.onPrimary : c.primary} />
        )}
        <Text style={[styles.btnText, { color: share ? c.onPrimary : c.primary }]} numberOfLines={1}>
          {busy === what ? t("sh_making") : `${text}${fmt ? ` (${fmt})` : ""}`}
        </Text>
      </Pressable>
    );
  };

  return (
    <View style={[styles.box, !compact && { backgroundColor: c.cardAlt, padding: space.sm }]}>
      {label ? (
        <View style={styles.head}>
          <Ionicons name="document-text-outline" size={16} color={c.muted} />
          <Text style={[styles.label, { color: c.text }]} numberOfLines={2}>
            {label}
          </Text>
        </View>
      ) : null}
      <View style={styles.row}>
        {btn("share")}
        {btn("save")}
      </View>
      {msg ? <Text style={[styles.msg, { color: msg.ok ? c.success : c.danger }]}>{msg.text}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: 6, borderRadius: radius.md },
  head: { flexDirection: "row", alignItems: "center", gap: 6 },
  label: { flex: 1, fontSize: 14, fontWeight: "800" },
  row: { flexDirection: "row", gap: 8 },
  btn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    minHeight: 42,
    paddingHorizontal: 10,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  btnText: { fontSize: 14, fontWeight: "800", flexShrink: 1 },
  msg: { fontSize: 13, fontWeight: "700", lineHeight: 18 },
});
