import { createContext, useContext } from "react";
import { Text, View } from "react-native";

import { AppButton } from "@/components/ui";
import { colors } from "@/theme";

/** 흐린 단추의 이유 (박사 요청 2026-11-29: 단추만 흐리게 하지 말고 왜 안 되는지 알려 주기)
 *  short = 단추 아래 한 줄, text = 눌렀을 때 웰디가 하는 말, go = 바로 해결하러 가는 단추 */
export type Why = { short: string; text: string; go?: { label: string; onPress: () => void } };
export type Need = { steel?: number; rods?: number; tech?: number; passes?: number };
export type WhyKit = { show: (w: Why) => void; lack: (c: Need) => Why | null; workers: () => Why; say: (text: string) => Why };
export const WhyCtx = createContext<WhyKit>({ show: () => null, lack: () => null, workers: () => ({ short: "", text: "" }), say: (text) => ({ short: text, text }) });
export const useWhy = () => useContext(WhyCtx);

/** 단추 아래 이유 한 줄 */
export function WhyNote({ why }: { why?: Why | null }) {
  return why ? <Text style={{ color: colors.danger, fontSize: 13, lineHeight: 18 }}>{why.short}</Text> : null;
}

/** 이유가 있으면 흐리게 보이되 누르면 웰디가 이유를 말해 주는 단추.
 *  note=false: 이유 글이 이미 옆에 있어 아래 한 줄을 또 붙이지 않을 때 */
export function GBtn({ why, note = true, ...p }: React.ComponentProps<typeof AppButton> & { why?: Why | null; note?: boolean }) {
  const kit = useWhy();
  if (!why) return <AppButton {...p} />;
  return (
    <View style={{ gap: 4 }}>
      <AppButton {...p} disabled={false} soft onPress={() => kit.show(why)} />
      {note ? <WhyNote why={why} /> : null}
    </View>
  );
}
