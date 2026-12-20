import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { loadLite } from "@/game/landLite";
import { clearTrail, installErrorRecorder, readTrail, type Trail } from "@/game/landTrail";

let checked = false;   // 앱을 연 뒤 한 번만 봄 (방금 끝난 공격과 겹치지 않게)

/** 지난 공격이 중간에 꺼졌으면 다음에 열 때 마지막 단계를 보여 줌 (박사 2026-12-20, 원인 찾기용). 사진 찍어 보내기 쉽게 */
export function LandTrailNotice() {
  const { t } = useTranslation();
  const [tr, setTr] = useState<Trail | null>(null);
  useEffect(() => {
    void loadLite();
    installErrorRecorder();
    if (checked) return;
    checked = true;
    void readTrail().then(setTr);
  }, []);
  if (!tr) return null;
  const close = () => { clearTrail(); setTr(null); };
  const when = new Date(tr.at);
  const hm = `${when.getMonth() + 1}/${when.getDate()} ${String(when.getHours()).padStart(2, "0")}:${String(when.getMinutes()).padStart(2, "0")}:${String(when.getSeconds()).padStart(2, "0")}`;
  return (
    <View style={[StyleSheet.absoluteFill, styles.bg]}>
      <View style={styles.box}>
        <Text style={styles.title}>{t("gm_tr_title")}</Text>
        <Text style={styles.step}>{t(`gm_tr_s_${tr.step}`, { n: tr.n })}</Text>
        {tr.step === "recv" ? <Text style={styles.small}>{t("gm_tr_crews", { n: tr.crews })}</Text> : null}
        <Text style={styles.small}>{t("gm_tr_lite")}: {tr.lite.length ? tr.lite.map((k) => t(`gm_lt_${k}`)).join(", ") : t("gm_tr_liteNone")}</Text>
        {tr.err ? <Text selectable style={styles.err}>{tr.err}</Text> : null}
        <Text style={styles.small}>{hm} · ver {tr.build} · {tr.os}</Text>
        <Text style={styles.info}>{t("gm_tr_info")}</Text>
        <Pressable onPress={close} style={styles.btn}>
          <Text style={styles.btnText}>{t("gm_ld_crashClose")}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bg: { backgroundColor: "#000000AA", alignItems: "center", justifyContent: "center", padding: 20 },
  box: { backgroundColor: "#0E2233", borderRadius: 14, borderWidth: 1, borderColor: "#FFD166", padding: 18, gap: 8, maxWidth: 420, width: "100%" },
  title: { color: "#FFD166", fontSize: 18, fontWeight: "800" },
  step: { color: "#fff", fontSize: 16, fontWeight: "700" },
  small: { color: "#9FB4C7", fontSize: 12 },
  info: { color: "#fff", fontSize: 13 },
  err: { color: "#FF8A80", fontSize: 12 },
  btn: { alignSelf: "flex-start", backgroundColor: "#2E86DE", borderRadius: 10, paddingHorizontal: 20, paddingVertical: 10, marginTop: 4 },
  btnText: { color: "#fff", fontSize: 15, fontWeight: "700" },
});
