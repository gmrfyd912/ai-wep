import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Speech from "expo-speech";
import { router } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, PixelRatio, ScrollView, StyleSheet, Switch, Text, View, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollViewInstance } from "react-native";
import { useTranslation } from "react-i18next";

import { voiceLang } from "@/components/StudyBuddy";
import { MarkableText, SentenceMarkBar, useSentenceMark } from "@/components/MarkableText";
import { Spot } from "@/components/Guide";
import { AppButton, Card, Screen } from "@/components/ui";
import { markClassCaption, readClassCaption } from "@/lib/api";
import { useRoleGuide } from "@/lib/guide";
import { useClassCaption } from "@/lib/classCaption";
import { fontScale } from "@/lib/fontScale";
import { colors, radius, space } from "@/theme";

const POLL_MS = 2000;
const HIST_MAX = 20000;
const PREF_KEY = "aiwep.classCaption";
const FS = [18, 22, 26, 32, 40];
/** 읽을 문장이 이보다 많이 밀리면 오래된 것은 건너뛴다 */
const SPEAK_KEEP = 2;

type Pref = { fs: number; ko: boolean; fast: boolean };

/** 받은 글에서 끝난 문장들을 떼어 낸다. 남은 글(아직 안 끝난 문장)을 같이 돌려준다 */
export function cutSentences(buf: string, force = false): [string[], string] {
  const out: string[] = [];
  let rest = buf;
  for (;;) {
    const m = rest.match(/^([\s\S]*?[.!?。？！…]+["')\]]?)(\s+|$)/);
    if (!m) break;
    if (m[1].trim()) out.push(m[1].trim());
    rest = rest.slice(m[0].length);
  }
  // 마침표가 없는 말(태국어 등)이 길어지거나, 한동안 새 글이 없으면 거기까지 읽는다
  if (rest.trim() && (force || rest.length > 140)) {
    const cut = force ? rest.length : rest.lastIndexOf(" ") > 60 ? rest.lastIndexOf(" ") : rest.length;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut);
  }
  return [out, rest];
}

/** 교육생 휴대폰 자막: 선생님 말이 내 언어로 이어져 나온다. 켜면 번역 문장을 휴대폰이 읽어 준다 (박사 승인 2026-12-04) */
export default function ClassCaptionScreen() {
  const { t, i18n } = useTranslation();
  const cap = useClassCaption();
  const lang = i18n.language;
  const mine = lang !== "ko";
  const [pref, setPref] = useState<Pref>({ fs: 2, ko: true, fast: false });
  const [text, setText] = useState<{ ko: string; tr: string; koPart: string; trPart: string; base: number | null }>({ ko: "", tr: "", koPart: "", trPart: "", base: null });
  const sm = useSentenceMark({ code: cap?.code });
  const [status, setStatus] = useState<"wait" | "live" | "paused" | "ended" | "retry">("wait");
  const [slow, setSlow] = useState(false);
  const [past, setPast] = useState(false);
  const [voice, setVoice] = useState(false);
  const [noVoice, setNoVoice] = useState(false);
  const [marked, setMarked] = useState(false);
  useRoleGuide("caption", !!cap && !!text.ko);

  const hist = useRef({ ko: "", tr: "" });
  const since = useRef<Record<string, number>>({});
  const phone = useRef(Math.random().toString(36).slice(2, 12));
  const fails = useRef(0);
  const box = useRef<ScrollViewInstance | null>(null);
  const pastRef = useRef(false);
  // 음성으로 듣기
  const voiceRef = useRef(false);
  const fastRef = useRef(false);
  const queue = useRef<string[]>([]);
  const speaking = useRef(false);
  const buf = useRef("");
  const quiet = useRef(0);

  useEffect(() => {
    AsyncStorage.getItem(PREF_KEY)
      .then((v) => v && setPref((p) => ({ ...p, ...JSON.parse(v) })))
      .catch(() => null);
  }, []);
  const save = (p: Pref) => {
    setPref(p);
    fastRef.current = p.fast;
    AsyncStorage.setItem(PREF_KEY, JSON.stringify(p)).catch(() => null);
  };
  useEffect(() => {
    fastRef.current = pref.fast;
  }, [pref.fast]);

  // 자막을 보는 동안 화면이 꺼지지 않게 (이 기능이 없는 설치본에서는 그냥 넘어간다)
  useEffect(() => {
    let off = () => {};
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const ka = require("expo-keep-awake") as { activateKeepAwakeAsync: (tag: string) => Promise<void>; deactivateKeepAwake: (tag: string) => Promise<void> };
      ka.activateKeepAwakeAsync("class-caption").catch(() => null);
      off = () => void ka.deactivateKeepAwake("class-caption").catch(() => null);
    } catch {
      // 없음
    }
    return () => off();
  }, []);

  const pump = useCallback(() => {
    if (!voiceRef.current || speaking.current) return;
    if (queue.current.length > SPEAK_KEEP + 1) queue.current = queue.current.slice(-SPEAK_KEEP);
    const next = queue.current.shift();
    if (!next) return;
    speaking.current = true;
    const done = () => {
      speaking.current = false;
      pump();
    };
    Speech.speak(next, { language: voiceLang(lang), rate: fastRef.current ? 1.3 : 1.0, onDone: done, onStopped: () => {
        speaking.current = false;
      }, onError: done });
  }, [lang]);

  const feedVoice = useCallback(
    (add: string) => {
      if (!voiceRef.current) return;
      if (add) {
        buf.current += add;
        quiet.current = 0;
      } else quiet.current += 1;
      const [list, rest] = cutSentences(buf.current, !add && quiet.current >= 2);
      buf.current = rest;
      if (list.length) {
        queue.current.push(...list);
        pump();
      }
    },
    [pump],
  );

  const stopVoice = useCallback(() => {
    voiceRef.current = false;
    queue.current = [];
    buf.current = "";
    speaking.current = false;
    Speech.stop().catch(() => null);
    setVoice(false);
  }, []);

  const toggleVoice = async (on: boolean) => {
    if (!on) return stopVoice();
    setNoVoice(false);
    try {
      const voices = await Speech.getAvailableVoicesAsync();
      const want = lang === "fil" ? ["tl", "fil"] : [lang];
      if (voices.length && !voices.some((v) => want.some((w) => v.language.toLowerCase().startsWith(w)))) return setNoVoice(true);
    } catch {
      // 목록을 못 받아도 읽어 보기는 한다
    }
    voiceRef.current = true;
    setVoice(true);
  };
  useEffect(() => stopVoice, [stopVoice]);

  const code = cap?.code;
  useEffect(() => {
    if (!code) return;
    hist.current = { ko: "", tr: "" };
    since.current = {};
    fails.current = 0;
    let alive = true;
    let busy = false;
    const poll = async () => {
      if (busy || AppState.currentState !== "active") return;
      busy = true;
      try {
        const d = await readClassCaption(code, lang, since.current, phone.current);
        if (!alive) return;
        fails.current = 0;
        if (!d) return setStatus("ended");
        const take = (key: "ko" | "tr", l: string) => {
          const s = d.streams[l];
          if (!s) return "";
          const add = s.delta ? s.text : "";
          hist.current[key] = (s.delta ? hist.current[key] + s.text : s.text).slice(-HIST_MAX);
          since.current[l] = s.n;
          return add;
        };
        take("ko", "ko");
        const add = mine ? take("tr", lang) : "";
        const live = d.status === "live";
        // 화면의 글이 수업 전체 글에서 몇 글자째부터인지 (지난 문장에 표시할 때 서버에 알려 준다. 서버가 아직 안 알려 주면 누를 수 없다)
        const ms = d.streams[mine ? lang : "ko"];
        const base = ms && typeof ms.off === "number" ? ms.n + ms.off - hist.current[mine ? "tr" : "ko"].length : null;
        setText({ ko: hist.current.ko, tr: hist.current.tr, koPart: live ? d.streams.ko?.partial ?? "" : "", trPart: live && mine ? d.streams[lang]?.partial ?? "" : "", base });
        setStatus(d.status);
        setSlow(mine && d.streams[lang]?.mode === "slow");
        feedVoice(add);
      } catch {
        fails.current += 1;
        if (alive && fails.current >= 3) setStatus("retry");
      } finally {
        busy = false;
      }
    };
    poll();
    const timer = setInterval(poll, POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [code, lang, mine, feedVoice]);

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    const p = contentOffset.y + layoutMeasurement.height < contentSize.height - 48;
    if (p !== pastRef.current) {
      pastRef.current = p;
      setPast(p);
    }
  };
  const toLive = () => {
    pastRef.current = false;
    setPast(false);
    box.current?.scrollToEnd({ animated: true });
  };

  // "이 부분 모르겠어요": 방금 선생님이 한 말에 표시를 남긴다 (수업 뒤 선생님에게 몇 명이 눌렀는지 전해진다)
  const mark = async () => {
    if (!cap || marked) return;
    setMarked(true);
    setTimeout(() => setMarked(false), 10000);
    try {
      await markClassCaption(cap.code);
    } catch {
      // 못 보냈어도 화면은 그대로 둔다
    }
  };

  if (!cap) {
    return (
      <Screen>
        <Card><Text style={styles.note}>{status === "wait" ? t("cc_none") : t("cc_ended")}</Text></Card>
        <AppButton label={t("cc_pastTitle")} icon="chatbox-ellipses-outline" variant="secondary" onPress={() => router.push("/class-captions")} />
      </Screen>
    );
  }
  const fs = FS[Math.max(0, Math.min(FS.length - 1, pref.fs))];
  // 한국어 칸: 딱 세 줄 높이로 맞추고 글을 아래에 붙여서, 지금 적히는 줄이 잘리지 않게 한다
  const koLine = Math.ceil(Math.round(20 * fontScale()) * PixelRatio.getFontScale());
  const main = mine ? text.tr : text.ko;
  const mainPart = mine ? text.trPart : text.koPart;
  const label = status === "ended" ? t("cc_ended") : status === "paused" ? t("cc_paused") : status === "retry" ? t("cc_retry") : "";
  return (
    <Screen scroll={false}>
      <View style={styles.wrap}>
        <Spot id="cc.bar" style={styles.bar}>
          <Text style={styles.course} numberOfLines={1}>{cap.course}{label ? ` · ${label}` : ""}</Text>
          <View style={styles.fsBtn}><AppButton label="A−" variant="secondary" disabled={pref.fs <= 0} onPress={() => save({ ...pref, fs: pref.fs - 1 })} /></View>
          <View style={styles.fsBtn}><AppButton label="A＋" variant="secondary" disabled={pref.fs >= FS.length - 1} onPress={() => save({ ...pref, fs: pref.fs + 1 })} /></View>
        </Spot>
        {mine ? (
          <Spot id="cc.opts" style={styles.opts}>
            <View style={styles.opt}>
              <Text style={styles.optLabel}>{t("cc_showKo")}</Text>
              <Switch value={pref.ko} onValueChange={(b) => save({ ...pref, ko: b })} trackColor={{ true: colors.primary, false: colors.border }} thumbColor={colors.card} accessibilityLabel={t("cc_showKo")} />
            </View>
            <View style={styles.opt}>
              <Text style={styles.optLabel}>{t("cc_voice")}</Text>
              <Switch value={voice} onValueChange={toggleVoice} trackColor={{ true: colors.primary, false: colors.border }} thumbColor={colors.card} accessibilityLabel={t("cc_voice")} />
            </View>
            {voice ? (
              <View style={styles.opt}>
                <Text style={styles.optLabel}>{t("cc_fast")}</Text>
                <Switch value={pref.fast} onValueChange={(b) => save({ ...pref, fast: b })} trackColor={{ true: colors.primary, false: colors.border }} thumbColor={colors.card} accessibilityLabel={t("cc_fast")} />
              </View>
            ) : null}
          </Spot>
        ) : null}
        {voice ? <Text style={styles.hint}>{t("cc_voiceHint")}</Text> : null}
        {noVoice ? <Text style={[styles.hint, { color: colors.warning }]}>{t("cc_noVoice")}</Text> : null}
        {slow ? <Text style={styles.hint}>{t("cc_slow")}</Text> : null}
        {mine && pref.ko ? (
          <View style={styles.koBox}>
            <View style={[styles.koIn, { maxHeight: koLine * 3 }]}>
              <Text style={styles.ko}>
                {text.ko.slice(-600)}
                <Text style={styles.part}>{text.koPart}</Text>
              </Text>
            </View>
          </View>
        ) : null}
        <Spot id="cc.box" style={{ flex: 1 }}>
        <ScrollView
          ref={box}
          style={[styles.box, past && styles.boxPast]}
          contentContainerStyle={styles.boxIn}
          onScroll={onScroll}
          scrollEventThrottle={100}
          onContentSizeChange={() => !pastRef.current && box.current?.scrollToEnd({ animated: false })}
        >
          {!main && !mainPart ? <Text style={styles.note}>{status === "ended" ? t("cc_ended") : t("cc_waiting")}</Text> : null}
          <MarkableText text={main} base={text.base} lang={mine ? lang : "ko"} pick={sm.pick} done={sm.done} onPick={sm.choose} style={[styles.main, { fontSize: fs, lineHeight: Math.round(fs * 1.4) }]}>
            <Text style={styles.part}>{mainPart}</Text>
          </MarkableText>
        </ScrollView>
        </Spot>
        {text.base !== null && !sm.pick && !sm.note && main ? <Text style={styles.hint}>{t("cc_markHint")}</Text> : null}
        <SentenceMarkBar m={sm} />
        {past ? <AppButton label={t("cc_toLive")} icon="arrow-down-outline" onPress={toLive} /> : null}
        {status === "live" || status === "paused" ? (
          <Spot id="cc.mark">
            <AppButton label={marked ? t("cc_marked") : t("cc_mark")} icon={marked ? "checkmark-outline" : "help-circle-outline"} variant="secondary" disabled={marked} onPress={mark} />
          </Spot>
        ) : null}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, gap: space.sm },
  bar: { flexDirection: "row", alignItems: "center", gap: space.sm },
  fsBtn: { width: 64 },
  course: { flex: 1, color: colors.text, fontWeight: "800", fontSize: 15 },
  opts: { flexDirection: "row", flexWrap: "wrap", columnGap: space.lg, rowGap: 4 },
  opt: { flexDirection: "row", alignItems: "center", gap: 6 },
  optLabel: { color: colors.text, fontSize: 14 },
  hint: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  note: { color: colors.muted, fontSize: 15, lineHeight: 22 },
  koIn: { overflow: "hidden", justifyContent: "flex-end" },
  koBox: { backgroundColor: colors.card, borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: 8 },
  ko: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  box: { flex: 1, backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 2, borderColor: "transparent" },
  boxPast: { borderColor: colors.warning },
  boxIn: { padding: space.md, flexGrow: 1, justifyContent: "flex-end" },
  main: { color: colors.text, fontWeight: "700" },
  part: { color: colors.muted },
});
