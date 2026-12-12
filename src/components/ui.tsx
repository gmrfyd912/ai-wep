import Ionicons from "@expo/vector-icons/Ionicons";
import { router } from "expo-router";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode, type RefObject } from "react";
import {
  ActivityIndicator,
  Keyboard,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ScrollViewInstance,
  type TextInputInstance,
  type TextInputProps,
  type ViewInstance,
  type ViewStyle,
} from "react-native";
import { currentToken, lastApiError } from "@/lib/api";
import { reportThisError, useFeedbackOn } from "@/lib/feedback";
import { noteScroll } from "@/lib/scrollBus";
import { useTranslation } from "react-i18next";
import { BottomTabBarHeightContext } from "expo-router/js-tabs";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

import { NotificationBell } from "@/components/NotificationBell";
import { GuideHelpButton, Spot } from "@/components/Guide";
import { GuideScrollContext } from "@/lib/guide";
import { colors as lightColors, radius, space, usePalette, scoreColor, type Palette } from "@/theme";

export type IconName = ComponentProps<typeof Ionicons>["name"];

/** Screen 이 입력칸(Field)에게 주는 기능: 누른 칸을 화면 위쪽으로 올리기, 다음 칸으로 넘어가기 */
type FormNav = {
  reveal: (input: TextInputInstance | null) => void;
  register: (input: RefObject<TextInputInstance | null>) => () => void;
  focusNext: (input: TextInputInstance | null) => boolean;
};
const FormNavContext = createContext<FormNav | null>(null);

const LABEL_SPACE = 40; // 칸 위의 이름표까지 보이도록 남기는 높이

/** 화면 기본 틀: 어두운 배경 + 스크롤.
 * 입력칸을 누르면 그 칸(이름표 포함)을 화면 맨 위쪽으로 올려서, 그 아래 칸들도 자판 위에 이어서 보이게 한다.
 * 자판 높이만큼 아래 여백을 두어 마지막 칸·버튼까지 올라올 수 있게 한다.
 * 자판 위치 값에 기대지 않고 스크롤 안에서의 칸 위치만 써서 안드로이드(화면 끝까지 그리기)·아이폰 모두 같게 동작한다. */
/** 탭 화면 맨 아래 여백: 가운데 사진 분석 단추가 탭 띠 위로 솟은 만큼 (점검 디4) */
const TAB_GAP = 28;

export function Screen({
  children,
  scroll = true,
  safeTop = false,
  scrollRef,
  onEndReached,
  footer,
}: {
  children: ReactNode;
  /** 화면 맨 아래에 붙어 있는 칸 (관리 화면의 저장 단추 등). 스크롤해도 늘 보임 */
  footer?: ReactNode;
  scroll?: boolean;
  safeTop?: boolean;
  scrollRef?: RefObject<ScrollViewInstance | null>;
  /** 맨 아래 가까이 내려오면 (목록 이어 받기) */
  onEndReached?: () => void;
}) {
  const { s: styles, c: colors } = useStyles();
  const edges = safeTop ? (["top", "left", "right"] as const) : (["left", "right"] as const);
  const innerRef = useRef<ScrollViewInstance | null>(null);
  const ref = scrollRef ?? innerRef;
  const contentRef = useRef<ViewInstance | null>(null);
  const inputs = useRef(new Set<RefObject<TextInputInstance | null>>());
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  // 웰디 사용법 안내가 짚을 칸이 화면 밖이면 여기까지 스크롤
  const guideScroll = useMemo(() => ({ scroll: ref, content: contentRef }), [ref]);
  // 안드로이드 아래 버튼 줄(홈·뒤로가기)·아이폰 홈 막대에 가리지 않게. 탭 화면은 탭 띠가 이미 비켜 주므로 0
  const insets = useSafeAreaInsets();
  const inTabs = useContext(BottomTabBarHeightContext) !== undefined;
  const bottomGap = inTabs ? 0 : insets.bottom;

  /** 스크롤 내용 안에서 칸의 위쪽 위치 */
  const topOf = useCallback(
    (input: TextInputInstance) =>
      new Promise<number | null>((resolve) => {
        const content = contentRef.current;
        if (!content) return resolve(null);
        input.measureLayout(
          content,
          (_x, y) => resolve(y),
          () => resolve(null),
        );
      }),
    [],
  );

  const reveal = useCallback(
    (input: TextInputInstance | null) => {
      if (!input) return;
      // 자판이 올라오고 여백이 생긴 뒤에도 한 번 더 맞춘다
      for (const delay of [60, 350]) {
        setTimeout(async () => {
          const y = await topOf(input);
          if (y != null) ref.current?.scrollTo({ y: Math.max(0, y - LABEL_SPACE), animated: true });
        }, delay);
      }
    },
    [ref, topOf],
  );

  const register = useCallback((input: RefObject<TextInputInstance | null>) => {
    inputs.current.add(input);
    return () => {
      inputs.current.delete(input);
    };
  }, []);

  /** 지금 칸 바로 아래에 있는 칸으로 넘어간다. 없으면 false */
  const focusNext = useCallback(
    (current: TextInputInstance | null) => {
      if (!current) return false;
      const list = [...inputs.current].map((r) => r.current).filter((x): x is TextInputInstance => !!x && x !== current);
      (async () => {
        const cy = await topOf(current);
        if (cy == null) return;
        let best: { y: number; input: TextInputInstance } | null = null;
        for (const input of list) {
          const y = await topOf(input);
          if (y != null && y > cy + 1 && (!best || y < best.y)) best = { y, input };
        }
        if (best) best.input.focus();
        else Keyboard.dismiss();
      })();
      return list.length > 0;
    },
    [topOf],
  );

  useEffect(() => {
    if (!scroll) return;
    const show = Keyboard.addListener("keyboardDidShow", (e) => {
      setKeyboardHeight(e.endCoordinates.height);
      reveal(TextInput.State.currentlyFocusedInput() as unknown as TextInputInstance | null);
    });
    const hide = Keyboard.addListener("keyboardDidHide", () => setKeyboardHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, [scroll, reveal]);

  return (
    <SafeAreaView style={styles.screen} edges={edges}>
      {scroll ? (
        <FormNavContext.Provider value={{ reveal, register, focusNext }}>
        <GuideScrollContext.Provider value={guideScroll}>
          <ScrollView
            ref={ref}
            contentContainerStyle={
              keyboardHeight
                ? { paddingBottom: keyboardHeight + space.xl * 2 }
                : inTabs
                  ? { paddingBottom: TAB_GAP }
                  : footer || !bottomGap
                    ? null
                    : { paddingBottom: bottomGap }
            }
            keyboardShouldPersistTaps="handled"
            scrollEventThrottle={200}
            onScroll={(e) => {
              noteScroll();
              if (!onEndReached) return;
              const { layoutMeasurement, contentOffset, contentSize } = e.nativeEvent;
              if (layoutMeasurement.height + contentOffset.y >= contentSize.height - 600) onEndReached();
            }}
          >
            {/* 칸 위치를 잴 기준 (스크롤 내용의 맨 위) */}
            <View ref={contentRef} style={styles.scrollContent}>
              {children}
            </View>
          </ScrollView>
        </GuideScrollContext.Provider>
        </FormNavContext.Provider>
      ) : (
        <View style={[styles.scrollContent, { flex: 1 }, !footer && bottomGap ? { paddingBottom: space.xl * 2 + bottomGap } : null]}>{children}</View>
      )}
      {footer && !keyboardHeight ? <View style={[styles.footer, bottomGap ? { paddingBottom: space.md + bottomGap } : null]}>{footer}</View> : null}
    </SafeAreaView>
  );
}

/**
 * 위험한 일 묶음 (지우기·끄기·초기화): 화면 맨 아래에 떼어 두고 빨간 테두리 칸 안에 (관리 화면 같은 틀)
 */
export function DangerZone({ title, children }: { title?: string; children: ReactNode }) {
  const { s: styles, c: colors } = useStyles();
  const { t } = useTranslation();
  return (
    <View style={styles.danger}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Ionicons name="warning-outline" size={16} color={colors.danger} />
        <Text style={styles.dangerTitle}>{title ?? t("common_dangerZone")}</Text>
      </View>
      {children}
    </View>
  );
}

export function Title({ children }: { children: ReactNode }) {
  const { s: styles, c: colors } = useStyles();
  return <Text style={styles.title}>{children}</Text>;
}

export function Subtitle({ children }: { children: ReactNode }) {
  const { s: styles, c: colors } = useStyles();
  return <Text style={styles.subtitle}>{children}</Text>;
}

export function SectionTitle({ children }: { children: ReactNode }) {
  const { s: styles, c: colors } = useStyles();
  return <Text style={styles.sectionTitle}>{children}</Text>;
}

export function Body({ children, muted }: { children: ReactNode; muted?: boolean }) {
  const { s: styles, c: colors } = useStyles();
  return <Text style={[styles.body, muted && { color: colors.muted }]}>{children}</Text>;
}

export function Card({
  children,
  onPress,
  style,
}: {
  children: ReactNode;
  onPress?: () => void;
  style?: ViewStyle;
}) {
  const { s: styles, c: colors } = useStyles();
  if (onPress) {
    return (
      <Pressable
        onPress={onPress}
        style={({ pressed }) => [styles.card, style, pressed && { opacity: 0.7 }]}
      >
        {children}
      </Pressable>
    );
  }
  return <View style={[styles.card, style]}>{children}</View>;
}

export function AppButton({
  label,
  onPress,
  variant = "primary",
  icon,
  disabled,
  soft,
  loading,
}: {
  label: string;
  /** Promise 를 돌려주면(비동기 작업) 끝날 때까지 단추에 돌아가는 표시가 뜨고 다시 누를 수 없다 */
  onPress?: () => unknown;
  variant?: "primary" | "secondary" | "danger";
  icon?: IconName;
  disabled?: boolean;
  /** 흐리게 보이지만 누를 수 있음 (눌렀을 때 왜 안 되는지 알려 줄 때) */
  soft?: boolean;
  /** 화면이 직접 '진행 중'을 알려 줄 때 */
  loading?: boolean;
}) {
  const { s: styles, c: colors } = useStyles();
  const [pending, setPending] = useState(false);
  const alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);
  const spin = pending || !!loading;
  // 주 단추 = 주황(한 화면에 하나), 보조 = 흰 바탕 테두리, 위험 = 빨강
  const bg = variant === "primary" ? colors.primary : variant === "danger" ? colors.danger : colors.secondaryBg;
  const fg = variant === "secondary" ? colors.text : colors.onPrimary;
  const press = () => {
    const r = onPress?.() as Promise<unknown> | undefined;
    if (r && typeof r.then === "function") {
      setPending(true);
      r.then(
        () => alive.current && setPending(false),
        () => alive.current && setPending(false),
      );
    }
  };
  return (
    <Pressable
      onPress={press}
      disabled={disabled || spin}
      accessibilityState={{ busy: spin, disabled: disabled || spin }}
      style={({ pressed }) => [
        styles.button,
        variant === "secondary" && styles.buttonSecondary,
        { backgroundColor: bg, opacity: spin ? 0.8 : disabled ? 0.4 : soft ? (pressed ? 0.35 : 0.45) : pressed ? 0.75 : 1 },
      ]}
    >
      {spin ? (
        <ActivityIndicator size="small" color={variant === "secondary" ? colors.primary : fg} />
      ) : icon ? (
        <Ionicons name={icon} size={20} color={variant === "secondary" ? colors.secondaryIcon : fg} />
      ) : null}
      <Text style={[styles.buttonText, { color: fg }]}>{label}</Text>
    </Pressable>
  );
}

export function Field({ label, onFocus, onSubmitEditing, returnKeyType, style, ...props }: TextInputProps & { label: string }) {
  const { s: styles, c: colors } = useStyles();
  const nav = useContext(FormNavContext);
  const inputRef = useRef<TextInputInstance | null>(null);
  const register = nav?.register;
  const editable = props.editable !== false;
  useEffect(() => (editable ? register?.(inputRef) : undefined), [register, editable]);
  return (
    <View style={{ gap: space.xs }}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        ref={inputRef}
        placeholderTextColor={colors.faint}
        autoCapitalize="none"
        style={[styles.input, style]}
        // 자판의 "다음" 키를 누르면 아래 칸으로 넘어간다 (화면이 따로 정한 동작이 있으면 그걸 따름)
        returnKeyType={returnKeyType ?? (onSubmitEditing ? "done" : "next")}
        submitBehavior={onSubmitEditing ? "blurAndSubmit" : "submit"}
        onSubmitEditing={(e) => {
          if (onSubmitEditing) onSubmitEditing(e);
          else nav?.focusNext(inputRef.current);
        }}
        onFocus={(e) => {
          nav?.reveal(inputRef.current); // 누른 칸을 화면 위쪽으로 올림
          onFocus?.(e);
        }}
        {...props}
      />
    </View>
  );
}

export function Label({ children }: { children: ReactNode }) {
  const { s: styles, c: colors } = useStyles();
  return <Text style={styles.label}>{children}</Text>;
}

/** 가로로 나열되는 선택 칩 */
export function Chips<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string }[];
  value: T | T[];
  onChange: (v: T) => void;
}) {
  const { s: styles, c: colors } = useStyles();
  const selected = Array.isArray(value) ? value : [value];
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
      {options.map((o) => {
        const on = selected.includes(o.value);
        return (
          <Pressable
            key={o.value}
            onPress={() => onChange(o.value)}
            style={[styles.chip, on && styles.chipOn]}
          >
            <Text style={[styles.chipText, on && styles.chipTextOn]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/** "n단계에서 연결됩니다" 안내 */
export function ComingSoon({ step }: { step: number }) {
  const { s: styles, c: colors } = useStyles();
  const { t } = useTranslation();
  return (
    <View style={styles.comingSoon}>
      <Ionicons name="construct-outline" size={14} color={colors.warning} />
      <Text style={styles.comingSoonText}>{t("common_comingSoon", { step })}</Text>
    </View>
  );
}

export function PreviewNotice() {
  const { s: styles, c: colors } = useStyles();
  const { t } = useTranslation();
  return <Text style={styles.previewNotice}>{t("common_previewNotice")}</Text>;
}

/** 목록 한 줄 (아이콘 + 제목 + 설명 + 화살표) */
export function ListRow({
  icon,
  title,
  desc,
  onPress,
  danger,
}: {
  icon: IconName;
  title: string;
  desc?: string;
  onPress?: () => void;
  danger?: boolean;
}) {
  const { s: styles, c: colors } = useStyles();
  return (
    <Card onPress={onPress} style={styles.listRow}>
      <View style={[styles.iconTile, { backgroundColor: danger ? colors.dangerDim : colors.primaryDim }]}>
        <Ionicons name={icon} size={22} color={danger ? colors.danger : colors.primary} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[styles.listTitle, danger && { color: colors.danger }]}>{title}</Text>
        {desc ? <Text style={styles.listDesc}>{desc}</Text> : null}
      </View>
      {onPress ? <Ionicons name="chevron-forward" size={18} color={colors.faint} /> : null}
    </Card>
  );
}

/** 화면 상태 3가지 (모든 화면 같은 모양): 불러오는 중 */
export function LoadingView({ label }: { label?: string }) {
  const { s: styles, c: colors } = useStyles();
  return (
    <View style={styles.state}>
      <ActivityIndicator color={colors.primary} size="large" />
      {label ? <Text style={styles.stateText}>{label}</Text> : null}
    </View>
  );
}

/** 화면 전체를 덮는 "처리 중" 동그라미 (로그아웃 등, 누른 뒤 바로 보이게. 덮는 동안 다른 곳은 눌리지 않음) */
export function BusyOverlay({ visible, label }: { visible: boolean; label?: string }) {
  const { s: styles, c: colors } = useStyles();
  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent onRequestClose={() => undefined}>
      <View style={styles.busyBack} accessibilityViewIsModal accessibilityLiveRegion="polite">
        <View style={styles.busyBox}>
          <ActivityIndicator color={colors.primary} size="large" />
          {label ? <Text style={styles.busyText}>{label}</Text> : null}
        </View>
      </View>
    </Modal>
  );
}

/** 비어 있음: 다음에 할 일 단추와 함께 */
export function EmptyView({ icon = "file-tray-outline", text, action, onAction }: { icon?: IconName; text: string; action?: string; onAction?: () => void }) {
  const { s: styles, c: colors } = useStyles();
  return (
    <View style={styles.state}>
      <Ionicons name={icon} size={40} color={colors.faint} />
      <Text style={styles.stateText}>{text}</Text>
      {action && onAction ? <AppButton label={action} onPress={onAction} /> : null}
    </View>
  );
}

/** 연결 실패: 다시 시도 단추 */
export function ErrorRetry({ text, onRetry }: { text?: string; onRetry?: () => void }) {
  const { t } = useTranslation();
  // 문의하기가 켜져 있으면 [이 오류 알리기] (오류 문구·지금 화면을 들고 글쓰기로)
  const fb = useFeedbackOn(!!currentToken());
  const { s: styles, c: colors } = useStyles();
  return (
    <View style={styles.state}>
      <Ionicons name="cloud-offline-outline" size={40} color={colors.danger} />
      <Text style={styles.stateText}>{text ?? t("error_network")}</Text>
      {lastApiError() ? <Text style={{ color: colors.faint, fontSize: 12 }}>{`(${lastApiError()})`}</Text> : null}
      {onRetry ? <AppButton label={t("common_retry")} icon="refresh" variant="secondary" onPress={onRetry} /> : null}
      {fb?.on ? (
        <Pressable onPress={() => reportThisError([text, lastApiError()].filter(Boolean).join(" · "))} hitSlop={10} accessibilityRole="link">
          <Text style={{ color: colors.primaryText, fontSize: 14, fontWeight: "700", textDecorationLine: "underline" }}>{t("fb_reportError")}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** 헤더 오른쪽: 알림(종) + 설정(톱니바퀴) 버튼 */
export function SettingsButton() {
  const { s: styles, c: colors } = useStyles();
  return (
    <Spot id="header.tools" style={{ flexDirection: "row", alignItems: "center", paddingRight: space.sm }}>
      <GuideHelpButton color={colors.headerText} />
      <NotificationBell />
      <Pressable onPress={() => router.push("/settings")} hitSlop={12} style={{ paddingHorizontal: space.sm }}>
        <Ionicons name="settings-outline" size={22} color={colors.headerText} />
      </Pressable>
    </Spot>
  );
}

/** 회색 이미지 자리 */
export function ImagePlaceholder({ label, height = 160 }: { label?: string; height?: number }) {
  const { s: styles, c: colors } = useStyles();
  return (
    <View style={[styles.imagePh, { height }]}>
      <Ionicons name="image-outline" size={28} color={colors.faint} />
      {label ? <Text style={styles.listDesc}>{label}</Text> : null}
    </View>
  );
}

export function ScoreBadge({ score }: { score: number }) {
  const { s: styles, c: colors } = useStyles();
  const { t } = useTranslation();
  const c = scoreColor(score, colors);
  const bg = c === colors.success ? colors.successDim : c === colors.warning ? colors.warningDim : colors.dangerDim;
  return (
    <View style={[styles.scoreBadge, { borderColor: c, backgroundColor: bg }]}>
      <Text style={[styles.scoreText, { color: c }]}>{t("common_points", { score })}</Text>
    </View>
  );
}

/** 맨 위 제목 띠: 남색 바탕 + 흰 글자 */
export const headerOptions = {
  headerStyle: { backgroundColor: lightColors.header },
  headerTintColor: lightColors.headerText,
  headerTitleStyle: { fontWeight: "700" as const, fontSize: 18 },
  headerShadowVisible: false,
  contentStyle: { backgroundColor: lightColors.bg },
};

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  scrollContent: { padding: space.lg, gap: space.md, paddingBottom: space.xl * 2 },
  footer: { backgroundColor: colors.card, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.md, gap: space.xs },
  danger: { borderWidth: 1, borderColor: colors.danger, borderRadius: radius.md, padding: space.md, gap: space.sm, marginTop: space.lg, backgroundColor: colors.dangerDim },
  dangerTitle: { color: colors.danger, fontSize: 14, fontWeight: "800" },
  title: { fontSize: 24, fontWeight: "800", color: colors.text },
  subtitle: { fontSize: 16, color: colors.muted, lineHeight: 23 },
  sectionTitle: { fontSize: 18, fontWeight: "800", color: colors.text, marginTop: space.sm },
  body: { fontSize: 16, color: colors.text, lineHeight: 24 },
  // 밝은 화면: 연한 바탕 위 흰 카드 + 부드러운 그림자 (박사 의견 2026-11-29: 음영이 있어야 칸이 잘 구분됨)
  // 게임 화면(어두운 색)은 예전처럼 테두리만
  card:
    colors === lightColors
      ? {
          backgroundColor: colors.card,
          borderColor: "#EDF0F5",
          borderWidth: 1,
          borderRadius: radius.lg,
          padding: space.lg,
          gap: space.sm,
          shadowColor: "#1E2A4A",
          shadowOpacity: 0.08,
          shadowRadius: 12,
          shadowOffset: { width: 0, height: 4 },
          elevation: 3,
        }
      : {
          backgroundColor: colors.card,
          borderColor: colors.border,
          borderWidth: 1,
          borderRadius: radius.lg,
          padding: space.lg,
          gap: space.sm,
        },
  iconTile: { width: 40, height: 40, borderRadius: radius.md, alignItems: "center", justifyContent: "center" },
  button: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    minHeight: 50,
    paddingVertical: 12,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
  },
  buttonSecondary: { borderWidth: 1.5, borderColor: colors.secondaryBorder },
  buttonText: { color: colors.onPrimary, fontSize: 16, fontWeight: "700", textAlign: "center", flexShrink: 1 },
  label: { color: colors.muted, fontSize: 14, fontWeight: "700" },
  input: {
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: 12,
    minHeight: 50,
    color: colors.text,
    fontSize: 16,
  },
  chipRow: { gap: space.sm, paddingVertical: space.xs },
  chip: {
    paddingHorizontal: space.md,
    paddingVertical: 9,
    minHeight: 40,
    justifyContent: "center",
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  chipOn: { backgroundColor: colors.primaryDim, borderColor: colors.primary },
  chipText: { color: colors.muted, fontSize: 15, fontWeight: "600" },
  chipTextOn: { color: colors.primaryText, fontWeight: "800" },
  comingSoon: { flexDirection: "row", alignItems: "center", gap: 6 },
  comingSoonText: { color: colors.warning, fontSize: 13 },
  previewNotice: { color: colors.faint, fontSize: 13, textAlign: "center" },
  listRow: { flexDirection: "row", alignItems: "center", gap: space.md },
  listTitle: { color: colors.text, fontSize: 16, fontWeight: "700" },
  listDesc: { color: colors.muted, fontSize: 14, marginTop: 2, lineHeight: 20 },
  imagePh: {
    backgroundColor: colors.cardAlt,
    borderRadius: radius.md,
    alignItems: "center",
    justifyContent: "center",
    gap: space.xs,
  },
  scoreBadge: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  scoreText: { fontSize: 14, fontWeight: "800" },
  state: { alignItems: "center", justifyContent: "center", gap: space.md, paddingVertical: space.xl * 2, paddingHorizontal: space.lg },
  stateText: { color: colors.muted, fontSize: 16, lineHeight: 24, textAlign: "center" },
  busyBack: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.45)" },
  busyBox: { minWidth: 200, alignItems: "center", gap: space.md, paddingVertical: space.xl, paddingHorizontal: space.lg, borderRadius: radius.lg, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border },
  busyText: { color: colors.text, fontSize: 17, fontWeight: "600", textAlign: "center" },
});

const styleCache = new WeakMap<Palette, ReturnType<typeof makeStyles>>();
/** 지금 색 묶음(밝은 화면 / 게임 화면)에 맞는 스타일 */
function useStyles() {
  const c = usePalette();
  let st = styleCache.get(c);
  if (!st) {
    st = makeStyles(c);
    styleCache.set(c, st);
  }
  return { s: st, c };
}
