import { useEffect, useState } from "react";

import { getMenuFlags, type MenuFlagKey } from "@/lib/api";

/**
 * 메뉴 정리 2단계 (1222-menu4): 관리자가 꺼 둔 기능을 메뉴에서 숨긴다.
 * 못 읽으면(서버가 아직 옛것이거나 인터넷이 약하면) 모두 켜진 것으로 본다 → 메뉴를 잘못 숨기지 않는다.
 * 10분 기억, 화면 여러 곳이 같이 쓴다.
 */
type Flags = Partial<Record<MenuFlagKey, boolean>>;
let cache: { at: number; v: Flags } | null = null;
let loading: Promise<Flags> | null = null;

export function loadMenuFlags(force = false): Promise<Flags> {
  if (!force && cache && Date.now() - cache.at < 10 * 60 * 1000) return Promise.resolve(cache.v);
  if (loading) return loading;
  loading = getMenuFlags()
    .then((r) => {
      cache = { at: Date.now(), v: r.on ?? {} };
      return cache.v;
    })
    .catch(() => cache?.v ?? {})
    .finally(() => {
      loading = null;
    });
  return loading;
}

export function forgetMenuFlags() {
  cache = null;
}

/** isOn(key): 꺼 둔 것만 false. 모르면 true */
export function useMenuFlags() {
  const [v, setV] = useState<Flags>(cache?.v ?? {});
  useEffect(() => {
    let live = true;
    loadMenuFlags().then((x) => live && setV(x));
    return () => {
      live = false;
    };
  }, []);
  return (key?: MenuFlagKey) => !key || v[key] !== false;
}
