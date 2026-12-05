import { useMemo, useState } from "react";
import { StyleSheet, Text, View, type StyleProp, type TextStyle } from "react-native";
import { useTranslation } from "react-i18next";

import { AppButton } from "@/components/ui";
import { markCaptionAt } from "@/lib/api";
import { colors, radius, space } from "@/theme";

type Seg = { start: number; text: string };

/** 글을 문장으로 나눈다 (start = 글에서 몇 글자째인지). 마침표가 없는 긴 말(태국어 등)은 띄어쓰기에서 끊는다 */
export function sentenceSegs(text: string): Seg[] {
  const out: Seg[] = [];
  const re = /[\s\S]*?(?:[.!?。？！…]+["')\]]?(?:\s+|$)|$)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) && m[0]) {
    let s = m[0];
    let at = m.index;
    while (s.length > 200) {
      const cut = s.lastIndexOf(" ", 160) > 60 ? s.lastIndexOf(" ", 160) + 1 : 160;
      out.push({ start: at, text: s.slice(0, cut) });
      s = s.slice(cut);
      at += cut;
    }
    out.push({ start: at, text: s });
  }
  return out;
}

export type MarkPick = { offset: number; lang: string; text: string };

/** 문장을 누를 수 있는 자막 글. 누른 문장은 색이 바뀌고(pick), 표시를 남긴 문장은 밑줄이 생긴다(done) */
export function MarkableText({
  text,
  base,
  lang,
  style,
  pick,
  done,
  onPick,
  children,
}: {
  text: string;
  /** text 의 첫 글자가 수업 전체 글에서 몇 글자째인지. null 이면 누를 수 없다 */
  base: number | null;
  lang: string;
  style?: StyleProp<TextStyle>;
  pick: MarkPick | null;
  done: Set<string>;
  onPick: (p: MarkPick) => void;
  children?: React.ReactNode;
}) {
  const segs = useMemo(() => sentenceSegs(text), [text]);
  if (base === null) {
    return (
      <Text style={style}>
        {text}
        {children}
      </Text>
    );
  }
  return (
    <Text style={style}>
      {segs.map((s) => {
        const off = base + s.start;
        const on = pick?.lang === lang && pick.offset === off;
        return (
          <Text
            key={off}
            onPress={s.text.trim() ? () => onPick({ offset: off, lang, text: s.text.trim() }) : undefined}
            style={on ? styles.on : done.has(`${lang}:${off}`) ? styles.done : undefined}
          >
            {s.text}
          </Text>
        );
      })}
      {children}
    </Text>
  );
}

/** 고른 문장에 "모르겠어요" 표시를 남기는 칸과 그 상태 */
export function useSentenceMark(target: { code?: string; lesson_id?: string }) {
  const [pick, setPick] = useState<MarkPick | null>(null);
  const [done, setDone] = useState<Set<string>>(new Set());
  const [note, setNote] = useState<"" | "ok" | "again" | "fail">("");
  const send = async () => {
    if (!pick) return;
    const p = pick;
    try {
      const r = await markCaptionAt({ ...target, lang: p.lang, offset: p.offset });
      setDone((v) => new Set(v).add(`${p.lang}:${p.offset}`));
      setNote(r.again ? "again" : "ok");
    } catch {
      setNote("fail");
    }
    setPick(null);
    setTimeout(() => setNote(""), 6000);
  };
  const choose = (p: MarkPick) => {
    setNote("");
    setPick(pick && pick.lang === p.lang && pick.offset === p.offset ? null : p);
  };
  return { pick, done, note, send, choose, cancel: () => setPick(null) };
}

export function SentenceMarkBar({ m }: { m: ReturnType<typeof useSentenceMark> }) {
  const { t } = useTranslation();
  if (!m.pick) {
    if (!m.note) return null;
    return <Text style={[styles.note, m.note === "fail" && { color: colors.danger }]}>{m.note === "ok" ? t("cc_markThisDone") : m.note === "again" ? t("cc_markAgain") : t("cc_markFail")}</Text>;
  }
  return (
    <View style={styles.bar}>
      <Text style={styles.picked} numberOfLines={2}>{m.pick.text}</Text>
      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          <AppButton label={t("cc_markThis")} icon="help-circle-outline" onPress={m.send} />
        </View>
        <View style={{ width: 96 }}>
          <AppButton label={t("common_cancel")} variant="secondary" onPress={m.cancel} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  on: { backgroundColor: colors.primaryDim, color: colors.primaryText },
  done: { textDecorationLine: "underline", textDecorationColor: colors.primary },
  bar: { backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.primary, padding: space.sm, gap: space.sm },
  picked: { color: colors.text, fontSize: 14, lineHeight: 20 },
  row: { flexDirection: "row", gap: space.sm },
  note: { color: colors.muted, fontSize: 14, lineHeight: 20, textAlign: "center" },
});
