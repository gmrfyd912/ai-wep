import { router } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Text } from "react-native";
import { useTranslation } from "react-i18next";

import { clock, lessonDate } from "@/app/lesson";
import { Card, EmptyView, ErrorRetry, ListRow, LoadingView, Screen } from "@/components/ui";
import { getPastCaptions, type PastCaption } from "@/lib/api";
import { colors } from "@/theme";
import { useRoleGuide } from "@/lib/guide";

/** 지난 수업 자막 목록 (내 반, 새 것부터). 누르면 내 언어로 다시 읽는다 */
export default function ClassCaptionsScreen() {
  const { t, i18n } = useTranslation();
  const [list, setList] = useState<PastCaption[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    setFailed(false);
    getPastCaptions()
      .then((r) => setList(r.lessons))
      .catch(() => setFailed(true));
  }, []);
  useEffect(load, [load]);

  useRoleGuide("captions", !!list?.length);
  if (failed) return <Screen><ErrorRetry onRetry={load} /></Screen>;
  if (!list) return <Screen><LoadingView /></Screen>;
  if (list.length === 0) return <Screen><EmptyView icon="chatbox-ellipses-outline" text={t("cc_pastNone")} /></Screen>;
  const lang = i18n.language;
  return (
    <Screen>
      <Card><Text style={{ color: colors.muted, fontSize: 13, lineHeight: 18 }}>{t("cc_pastLegend")}</Text></Card>
      {list.map((l) => (
        <ListRow
          key={l.id}
          icon="chatbox-ellipses-outline"
          title={`${lessonDate(l.started_at, lang)} · ${l.course_name}`}
          desc={`${clock(l.seconds)} · ${lang === "ko" || l.langs.includes(lang) ? t("cc_pastHas") : t("cc_pastKoOnly")}`}
          onPress={() => router.push({ pathname: "/class-caption-past", params: { id: l.id } })}
        />
      ))}
    </Screen>
  );
}
