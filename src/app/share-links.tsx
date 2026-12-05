import Ionicons from "@expo/vector-icons/Ionicons";
import { useState } from "react";
import { Modal, Platform, Pressable, Share, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useTranslation } from "react-i18next";

import { Spot } from "@/components/Guide";
import { QrCode } from "@/components/QrCode";
import { AppButton, Card, Screen } from "@/components/ui";
import { CAPTION_PC_URL, CAPTION_URL, INSTALL_URL } from "@/lib/api";
import type { IconName } from "@/components/ui";
import { useRoleGuide } from "@/lib/guide";
import { useSession } from "@/state/session";
import { colors, font, radius, space } from "@/theme";

type LinkItem = { id: string; icon: IconName; title: string; desc: string; url: string };

/** 링크 공유 (박사 요청 2026-12-05): 앱 설치 페이지는 모두, 투명 자막 프로그램·교실 자막 웹은 교육생 빼고. 링크마다 보내기·복사, QR 크게 보기 */
export default function ShareLinksScreen() {
  const { t } = useTranslation();
  const { user } = useSession();
  useRoleGuide("share");
  const [copied, setCopied] = useState("");
  const [qr, setQr] = useState<LinkItem | null>(null);
  const { width, height } = useWindowDimensions();

  const links: LinkItem[] = [
    { id: "install", icon: "download-outline", title: t("sl_install"), desc: t("sl_installDesc"), url: INSTALL_URL },
  ];
  if (user && user.role !== "student") {
    links.push(
      { id: "pc", icon: "desktop-outline", title: t("sl_pc"), desc: t("sl_pcDesc"), url: `https://${CAPTION_PC_URL}` },
      { id: "web", icon: "tv-outline", title: t("sl_web"), desc: t("sl_webDesc"), url: `https://${CAPTION_URL}` },
    );
  }

  // 휴대폰: 보내기 창(카카오톡·문자·복사), 웹: 바로 복사
  const send = async (it: LinkItem) => {
    try {
      if (Platform.OS === "web") {
        await navigator.clipboard.writeText(it.url);
        setCopied(it.id);
        setTimeout(() => setCopied(""), 3000);
      } else await Share.share({ message: `${it.title}\n${it.url}` });
    } catch {
      // 보내기 창을 그냥 닫은 경우
    }
  };

  const qrSize = Math.min(width - 64, height - 300, 420);

  return (
    <Screen>
      <Text style={styles.intro}>{t("sl_intro")}</Text>
      {links.map((it, i) => (
        <Spot key={it.id} id={i === 0 ? "sl.first" : `sl.${it.id}`}>
          <Card style={styles.card}>
            <View style={styles.head}>
              <View style={styles.tile}>
                <Ionicons name={it.icon} size={22} color={colors.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.title}>{it.title}</Text>
                <Text style={styles.desc}>{it.desc}</Text>
              </View>
            </View>
            <Text style={styles.url} selectable>
              {it.url}
            </Text>
            <View style={styles.btns}>
              <View style={{ flex: 1 }}>
                <AppButton
                  label={copied === it.id ? t("sl_copied") : Platform.OS === "web" ? t("sl_copy") : t("sl_send")}
                  icon={copied === it.id ? "checkmark" : Platform.OS === "web" ? "copy-outline" : "share-outline"}
                  variant="secondary"
                  onPress={() => send(it)}
                />
              </View>
              <View style={{ flex: 1 }}>
                <AppButton label={t("sl_qr")} icon="qr-code-outline" variant="secondary" onPress={() => setQr(it)} />
              </View>
            </View>
          </Card>
        </Spot>
      ))}

      {/* QR 크게 보기: 화면 가득 밝게 → 다른 사람이 휴대폰 카메라로 찍으면 바로 열림 */}
      <Modal visible={!!qr} transparent={false} animationType="fade" onRequestClose={() => setQr(null)}>
        {qr ? (
          <Pressable style={styles.qrPage} onPress={() => setQr(null)} accessibilityRole="button" accessibilityLabel={t("sl_close")}>
            <Text style={styles.qrTitle}>{qr.title}</Text>
            <Text style={styles.qrHint}>{t("sl_qrHint")}</Text>
            <View style={styles.qrBox}>
              <QrCode value={qr.url} size={qrSize} />
            </View>
            <Text style={styles.qrUrl}>{qr.url}</Text>
            <View style={styles.qrClose}>
              <Ionicons name="close" size={20} color={colors.text} />
              <Text style={styles.qrCloseText}>{t("sl_close")}</Text>
            </View>
          </Pressable>
        ) : null}
      </Modal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  intro: { fontSize: font.sub, color: colors.muted, lineHeight: 20 },
  card: { gap: space.sm },
  head: { flexDirection: "row", alignItems: "center", gap: space.md },
  tile: {
    width: 44,
    height: 44,
    borderRadius: radius.md,
    backgroundColor: colors.primaryDim,
    alignItems: "center",
    justifyContent: "center",
  },
  title: { fontSize: font.body, fontWeight: "700", color: colors.text },
  desc: { fontSize: font.sub, color: colors.muted, marginTop: 2, lineHeight: 19 },
  url: {
    fontSize: font.min,
    color: colors.primaryText,
    backgroundColor: colors.cardAlt,
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: 6,
  },
  btns: { flexDirection: "row", gap: space.sm },
  qrPage: { flex: 1, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center", padding: space.lg, gap: space.md },
  qrTitle: { fontSize: 22, fontWeight: "800", color: "#18213A", textAlign: "center" },
  qrHint: { fontSize: font.body, color: "#5F6880", textAlign: "center" },
  qrBox: { padding: space.sm, backgroundColor: "#FFFFFF" },
  qrUrl: { fontSize: font.sub, color: "#18213A", textAlign: "center" },
  qrClose: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "#E1E5EC",
  },
  qrCloseText: { fontSize: font.body, color: colors.text, fontWeight: "600" },
});
