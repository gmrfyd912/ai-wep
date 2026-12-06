/** 약한 와이파이 대비 (박사 승인 2026-12-06)
 * - 인터넷이 끊기면 화면 아래쪽에 작은 띠: "인터넷 연결이 끊겼어요. 다시 연결되면 자동으로 이어져요"
 * - 끊긴 동안 15초마다 서버를 두드려 돌아왔는지 본다.
 * - 로그인한 사람의 "보낼 사진함"을 불러오고, 앱이 켜져 있는 동안 30초마다·앱으로 돌아올 때·연결이 돌아올 때 사진을 올린다. */
import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect } from "react";
import { AppState, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { wakeServer } from "@/lib/api";
import { onOnline, useOnline } from "@/lib/netStatus";
import { RETRY_MS, runOutbox, setOutboxUser } from "@/lib/outbox";
import { useSession } from "@/state/session";
import { font, space } from "@/theme";

const PING_MS = 15000;

export function OfflineBar() {
  const { t } = useTranslation();
  const { user } = useSession();
  const online = useOnline();
  const insets = useSafeAreaInsets();
  const uid = user?.id ?? null;

  // 보낼 사진함: 사람별로 불러오고 올리기
  useEffect(() => {
    void setOutboxUser(uid).then(() => runOutbox());
    if (!uid) return;
    const tick = setInterval(() => void runOutbox(), RETRY_MS);
    const app = AppState.addEventListener("change", (s) => {
      if (s === "active") void runOutbox();
    });
    const net = onOnline((v) => {
      if (v) void runOutbox();
    });
    return () => {
      clearInterval(tick);
      app.remove();
      net();
    };
  }, [uid]);

  // 끊긴 동안: 15초마다 서버를 두드려 본다 (대답이 오면 api 가 '연결됨'으로 바꾼다)
  useEffect(() => {
    if (online) return;
    const id = setInterval(() => void wakeServer().catch(() => null), PING_MS);
    return () => clearInterval(id);
  }, [online]);

  if (online || !uid) return null;
  return (
    <View pointerEvents="none" style={[styles.wrap, { bottom: insets.bottom + 72 }]}>
      <View style={styles.bar} accessibilityLiveRegion="polite">
        <Ionicons name="cloud-offline-outline" size={16} color="#FFFFFF" />
        <Text style={styles.text}>{t("net_offline")}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: "absolute", left: 0, right: 0, alignItems: "center", paddingHorizontal: space.md },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "rgba(24,33,58,0.92)",
    borderRadius: 999,
    paddingVertical: 8,
    paddingHorizontal: 14,
    maxWidth: 520,
  },
  text: { color: "#FFFFFF", fontSize: font.sub, fontWeight: "600", flexShrink: 1 },
});
