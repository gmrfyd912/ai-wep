// 교육생 휴대폰 자막: 지금 내 반 수업에 자막이 있는지 (돌발 OX 를 3초마다 묻는 응답에 같이 실려 온다).
import { useSyncExternalStore } from "react";

export type ClassCaption = { code: string; course: string };

let cur: ClassCaption | null = null;
const subs = new Set<() => void>();

export function setClassCaption(c: ClassCaption | null | undefined) {
  const next = c ?? null;
  if (next?.code === cur?.code && next?.course === cur?.course) return;
  cur = next;
  subs.forEach((f) => f());
}

const subscribe = (f: () => void) => {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
};

export const useClassCaption = () => useSyncExternalStore(subscribe, () => cur, () => cur);
