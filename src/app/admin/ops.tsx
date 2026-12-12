import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Text } from "react-native";
import { useTranslation } from "react-i18next";

import { BackupLine, MenuGroups, MenuTile, menuStyles, type MenuGroup, type MenuItem } from "@/components/AdminMenu";
import { Spot } from "@/components/Guide";
import { TINT } from "@/components/tiles";
import { Screen } from "@/components/ui";
import { getAdminOverview, type AdminOverview } from "@/lib/api";
import { useGuide } from "@/lib/guide";
import { SUPPORT_ADMIN_HREF } from "@/lib/menus";

/** 관리자 '운영' 탭 (1212-menu1): 비용·분석 시간·앱 버전·링크 공유·문의 관리 → 맨 아래 자료 백업과 학습용 사진 받기 */
export default function AdminOps() {
  const { t } = useTranslation();
  const [ov, setOv] = useState<AdminOverview | null>(null);
  useGuide("admin.ops");
  useFocusEffect(
    useCallback(() => {
      getAdminOverview()
        .then(setOv)
        .catch(() => setOv(null));
    }, []),
  );
  const items: MenuItem[] = [
    { icon: "cash-outline", title: t("cost_title"), desc: t("cost_desc"), href: "/manage/costs" },
    { icon: "timer-outline", title: t("atm_title"), desc: t("atm_desc"), href: "/manage/analyze-time" },
    { icon: "phone-portrait-outline", title: t("av_title"), desc: t("av_desc"), href: "/manage/app-version" },
    { icon: "share-social-outline", title: t("sl_title"), desc: t("sl_rowDesc"), href: "/share-links" },
  ];
  if (SUPPORT_ADMIN_HREF) items.push({ icon: "chatbubble-ellipses-outline", title: t("mn_supportAdmin"), desc: t("mn_supportAdminDesc"), href: SUPPORT_ADMIN_HREF });
  const groups: MenuGroup[] = [{ title: t("tab_adOps"), tint: TINT.navy, spot: "ad.ops", items }];
  return (
    <Screen>
      <MenuGroups groups={groups} />
      {/* 시스템: 결과가 큰 메뉴는 맨 아래에 따로 */}
      <Spot id="ad.system" style={menuStyles.system}>
        <Text style={menuStyles.systemTitle}>{t("ad_gSystem")}</Text>
        {ov?.backup ? <BackupLine b={ov.backup} /> : null}
        <MenuTile
          it={{ icon: "cloud-download-outline", title: t("admin_training"), desc: t("admin_trainingDesc"), href: "/manage/training" }}
          tint={TINT.red}
          wide
        />
      </Spot>
    </Screen>
  );
}
