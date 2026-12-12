import { StyleSheet, Text } from "react-native";
import { useTranslation } from "react-i18next";

import { Card } from "@/components/ui";
import type { Diag } from "@/lib/lesson";
import { useSession } from "@/state/session";
import { colors, space } from "@/theme";

/**
 * 점검 숫자: 화면이 꺼진 동안 마이크 → 받아쓰기 서비스 → 글자 중 어디서 끊기는지.
 * 관리자에게만, 화면이 한 번이라도 꺼졌다 켜진 뒤에만 보인다 (다시 끊기면 이 숫자로 원인을 찾는다).
 */
export function DiagCard({ d }: { d: Diag | null }) {
  const { t } = useTranslation();
  const { role } = useSession();
  if (role !== "admin" || !d || !d.n) return null;
  return (
    <Card style={styles.card}>
      <Text style={styles.text}>
        {t("ls_diag", { n: d.n, off: d.offS, mic: d.micS, zero: d.zeroS, peak: d.peak, sent: d.sentS, wait: d.waitS, msgs: d.msgs, chars: d.chars, drops: d.drops, flips: d.flips })}
      </Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.xs },
  text: { color: colors.muted, fontSize: 13, lineHeight: 19 },
});
