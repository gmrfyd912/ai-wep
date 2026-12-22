import Ionicons from "@expo/vector-icons/Ionicons";
import { router, type Href } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "react-i18next";

import { Spot } from "@/components/Guide";
import { Tile, type Tint } from "@/components/tiles";
import { SectionTitle, type IconName } from "@/components/ui";
import type { BackupStatus, MenuFlagKey } from "@/lib/api";
import { useMenuFlags } from "@/lib/menuFlags";
import { colors, font, radius, space } from "@/theme";

/**
 * 관리자 탭 화면들(홈·과정·회원·교육 내용·기능 설정·운영)이 같이 쓰는 2칸 바둑판 메뉴 (메뉴 재정리 1212-menu1).
 * 메뉴 설명은 접근성 안내로만 (화면에는 이름만, 칸을 작게).
 */
/** flag: 관리자가 끌 수 있는 기능이면 그 이름. 꺼져 있으면 흐리게 + '꺼짐' (1222-menu4) */
export type MenuItem = { icon: IconName; title: string; desc: string; href: Href; flag?: MenuFlagKey };
export type MenuGroup = { title: string; tint: Tint; items: MenuItem[]; spot?: string };

/** 묶음 제목 + 2칸 바둑판. spot 이 있으면 웰디 안내가 짚을 수 있게 */
export function MenuGroups({ groups }: { groups: MenuGroup[] }) {
  return (
    <>
      {groups.map((g) => {
        const body = (
          <>
            <SectionTitle>{g.title}</SectionTitle>
            <View style={menuStyles.grid}>
              {g.items.map((it) => (
                <MenuTile key={it.title + String(it.href)} it={it} tint={g.tint} />
              ))}
            </View>
          </>
        );
        return g.spot ? (
          <Spot key={g.title} id={g.spot} style={{ gap: space.sm }}>
            {body}
          </Spot>
        ) : (
          <View key={g.title} style={{ gap: space.sm }}>
            {body}
          </View>
        );
      })}
    </>
  );
}

/** 자료 정기 백업(매일 03:00 구글 드라이브) 상태 한 칸: 정상이면 초록 구름, 실패·멈춤이면 빨간 글 */
export function BackupLine({ b }: { b: BackupStatus }) {
  const { t, i18n } = useTranslation();
  const when = (iso: string | null) =>
    iso ? new Date(iso).toLocaleString(i18n.language, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
  const gb = (n: number | null) => (n == null ? "—" : `${(n / 1024 ** 3).toFixed(1)}GB`);
  const bad = b.state !== "ok";
  const head =
    b.state === "ok"
      ? t("bk_ok", { when: when(b.last_ok_at) })
      : b.state === "failed"
        ? t("bk_failed", { when: when(b.failed_at) })
        : b.state === "stale"
          ? t("bk_stale", { when: when(b.last_ok_at) })
          : t("bk_none");
  return (
    <View style={[menuStyles.menu, menuStyles.backup, bad && { borderColor: colors.danger }]} accessibilityLabel={`${t("bk_title")} ${head}`}>
      <Ionicons name={bad ? "cloud-offline-outline" : "cloud-done-outline"} size={26} color={bad ? colors.danger : colors.success} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={menuStyles.menuText}>{t("bk_title")}</Text>
        <Text style={[menuStyles.statLabel, bad && { color: colors.danger, fontWeight: "700" }]}>{head}</Text>
        {b.last_ok_at ? (
          <Text style={menuStyles.statLabel}>{t("bk_detail", { rows: (b.rows ?? 0).toLocaleString(), photos: b.new_photos ?? 0, free: gb(b.drive_free) })}</Text>
        ) : null}
        {b.note ? <Text style={[menuStyles.statLabel, { color: colors.danger }]}>{b.note}</Text> : null}
        {b.verify_at ? (
          <Text style={[menuStyles.statLabel, !b.verify_ok && { color: colors.danger }]}>
            {t(b.verify_ok ? "bk_verifyOk" : "bk_verifyBad", { when: when(b.verify_at) })}
          </Text>
        ) : null}
        {b.originals ? (
          <Text style={[menuStyles.statLabel, !b.originals.ok && { color: colors.danger }]}>
            {t("bk_originals", { when: when(b.originals.at) })}
            {"\n"}
            {b.originals.message}
          </Text>
        ) : null}
        <Text style={menuStyles.statLabel}>{t("bk_help")}</Text>
      </View>
    </View>
  );
}

export function MenuTile({ it, tint, wide }: { it: MenuItem; tint: Tint; wide?: boolean }) {
  const { t } = useTranslation();
  const isOn = useMenuFlags();
  const off = !isOn(it.flag);
  return (
    <Pressable
      onPress={() => router.push(it.href)}
      style={({ pressed }) => [menuStyles.menu, wide && { width: "100%" }, off && { opacity: 0.55 }, pressed && { opacity: 0.7 }]}
      accessibilityRole="button"
      accessibilityLabel={off ? `${it.title} · ${t("mf_off")}` : it.title}
      accessibilityHint={it.desc}
    >
      <Tile icon={it.icon} tint={tint} size={36} />
      <View style={{ flex: 1 }}>
        <Text style={menuStyles.menuText} numberOfLines={2}>
          {it.title}
        </Text>
        {off ? <Text style={menuStyles.offText}>{t("mf_off")}</Text> : null}
      </View>
    </Pressable>
  );
}

const card = {
  backgroundColor: colors.card,
  borderRadius: radius.md,
  borderWidth: 1,
  borderColor: "#EDF0F5",
  shadowColor: "#1E2A4A",
  shadowOpacity: 0.08,
  shadowRadius: 8,
  shadowOffset: { width: 0, height: 4 },
  elevation: 3,
} as const;

export const menuStyles = StyleSheet.create({
  offText: { color: colors.muted, fontSize: 12, fontWeight: "700" },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  stat: { ...card, width: "48.5%", padding: space.md, gap: 2 },
  statTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.primary },
  statNum: { color: colors.text, fontSize: 26, fontWeight: "900" },
  statLabel: { color: colors.muted, fontSize: font.min },
  menu: { ...card, width: "48.5%", minHeight: 64, flexDirection: "row", alignItems: "center", gap: space.sm, padding: space.md },
  menuText: { flex: 1, color: colors.text, fontSize: font.sub, fontWeight: "700" },
  system: { gap: space.sm, marginTop: space.lg, paddingTop: space.md, borderTopWidth: 1, borderTopColor: colors.border },
  backup: { width: "100%", alignItems: "flex-start" },
  systemTitle: { color: colors.muted, fontSize: font.sub, fontWeight: "800" },
});
