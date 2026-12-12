import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useState } from "react";
import { Linking, Platform, StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";

import { AppButton, Body, Card } from "@/components/ui";
import { space } from "@/theme";

const KEY = "aiwep.batteryTip";

/**
 * 수업·회의 듣기 중 한 번 띄우는 안내 (안드로이드): 배터리 사용을 "제한 없음"으로 해 두면 화면이 꺼져도 끊기지 않는다.
 * [배터리 설정 열기] = 이 앱의 정보 화면(그 안의 배터리)을 연다. 누르거나 [다시 보지 않기]를 누르면 다시 안 띄운다.
 */
export function BatteryTip() {
  const { t } = useTranslation();
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (Platform.OS !== "android") return;
    AsyncStorage.getItem(KEY)
      .then((v) => setShow(v !== "ok"))
      .catch(() => null);
  }, []);
  if (!show) return null;
  const done = () => {
    setShow(false);
    AsyncStorage.setItem(KEY, "ok").catch(() => null);
  };
  return (
    <Card style={styles.card}>
      <Body>{t("ls_batteryTip")}</Body>
      <View style={styles.row}>
        <AppButton
          label={t("ls_batteryOpen")}
          icon="battery-charging-outline"
          onPress={() => {
            done();
            Linking.openSettings().catch(() => null);
          }}
        />
        <AppButton label={t("ls_batteryLater")} variant="secondary" onPress={done} />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.sm },
  row: { gap: space.sm },
});
