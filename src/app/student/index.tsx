import Ionicons from "@expo/vector-icons/Ionicons";
import { router } from "expo-router";
import { StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { Body, Card, PreviewNotice, Screen, ScoreBadge, SectionTitle, Title } from "@/components/ui";
import { ME_STUDENT_ID, RESULTS, studentById } from "@/mock/data";
import { useSession } from "@/state/session";
import { colors, space } from "@/theme";

export default function StudentHome() {
  const { t } = useTranslation();
  const { user } = useSession();
  const me = studentById(ME_STUDENT_ID)!;
  const latest = RESULTS.find((r) => r.studentId === me.id);

  return (
    <Screen>
      <Title>{t("home_greeting", { name: user?.name ?? "" })}</Title>
      <Text style={styles.course}>{user?.courses.map((c) => c.name).join(", ")}</Text>

      <Card onPress={() => router.push("/student/upload")} style={styles.cta}>
        <Ionicons name="camera" size={32} color={colors.onPrimary} />
        <View style={{ flex: 1 }}>
          <Text style={styles.ctaTitle}>{t("home_uploadCta")}</Text>
          <Text style={styles.ctaDesc}>{t("home_uploadCtaDesc")}</Text>
        </View>
      </Card>

      {latest ? (
        <>
          <SectionTitle>{t("home_recentResult")}</SectionTitle>
          <Card onPress={() => router.push(`/result/${latest.id}`)} style={styles.row}>
            <Ionicons name="analytics-outline" size={24} color={colors.primary} />
            <Body>{t("result_title")}</Body>
            <View style={{ flex: 1 }} />
            <ScoreBadge score={latest.score} />
          </Card>
        </>
      ) : null}

      <SectionTitle>{t("home_theory")}</SectionTitle>
      <Card onPress={() => router.push("/student/theory")} style={styles.row}>
        <Ionicons name="book-outline" size={24} color={colors.primary} />
        <Body>{t("home_theoryDesc")}</Body>
      </Card>
      <PreviewNotice />
    </Screen>
  );
}

const styles = StyleSheet.create({
  course: { color: colors.primaryText, fontWeight: "700" },
  cta: { flexDirection: "row", alignItems: "center", gap: space.md, backgroundColor: colors.primary, borderColor: colors.primary },
  ctaTitle: { color: colors.onPrimary, fontSize: 18, fontWeight: "800" },
  ctaDesc: { color: colors.onPrimary, opacity: 0.9, fontSize: 14, marginTop: 2 },
  row: { flexDirection: "row", alignItems: "center", gap: space.md },
});
