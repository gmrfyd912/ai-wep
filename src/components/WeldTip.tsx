import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { colors, font, radius, space } from "@/theme";

const COUNT = 10;
const EVERY_MS = 6000;

/** 로그인 기다리는 동안 보여 주는 용접 상식 한 줄 (6초마다 바뀜) */
export function WeldTip() {
  const { t } = useTranslation();
  const [i, setI] = useState(() => Math.floor(Math.random() * COUNT));
  useEffect(() => {
    const id = setInterval(() => setI((n) => (n + 1) % COUNT), EVERY_MS);
    return () => clearInterval(id);
  }, []);
  return (
    <View style={styles.box} accessibilityLiveRegion="polite">
      <View style={styles.head}>
        <Ionicons name="bulb-outline" size={18} color={colors.primary} />
        <Text style={styles.title}>{t("tip_title")}</Text>
      </View>
      <Text style={styles.text}>{t(`tip_${i + 1}`)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { backgroundColor: colors.primaryDim, borderRadius: radius.md, padding: space.md, gap: space.xs, marginTop: space.sm },
  head: { flexDirection: "row", alignItems: "center", gap: space.xs },
  title: { color: colors.primaryText, fontSize: font.sub, fontWeight: "800" },
  text: { color: colors.text, fontSize: font.sub, lineHeight: 21 },
});
