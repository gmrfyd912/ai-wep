import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Text } from "react-native";
import { useTranslation } from "react-i18next";

import { LessonFullPanel } from "@/components/LessonFull";
import { AppButton, DangerZone, Screen } from "@/components/ui";
import { deleteLessonFull } from "@/lib/api";
import { colors } from "@/theme";

/** 수업 정리본 하나 (수업 요약 목록에서 열기). 받아쓴 글이 보관 기간이 지나 지워져도 정리본은 남아 있다. */
export default function LessonFullScreen() {
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [ask, setAsk] = useState(false);
  const [err, setErr] = useState("");
  const remove = async () => {
    try {
      await deleteLessonFull(id);
      router.back();
    } catch {
      setErr(t("error_network"));
    }
  };
  return (
    <Screen>
      <LessonFullPanel fullId={id} />
      {err ? <Text style={{ color: colors.danger }}>{err}</Text> : null}
      <DangerZone>
        {ask ? (
          <>
            <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 18 }}>{t("lf_deleteAsk")}</Text>
            <AppButton label={t("ls_deleteYes")} icon="trash-outline" variant="danger" onPress={remove} />
            <AppButton label={t("common_cancel")} variant="secondary" onPress={() => setAsk(false)} />
          </>
        ) : (
          <AppButton label={t("lf_delete")} icon="trash-outline" variant="secondary" onPress={() => setAsk(true)} />
        )}
      </DangerZone>
    </Screen>
  );
}
