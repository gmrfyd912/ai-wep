/** 인터넷 연결 상태 (약한 와이파이 대비, 박사 승인 2026-12-06).
 * 따로 네이티브 기능을 쓰지 않고, 서버에 보낸 요청이 "연결 실패"로 끝났는지로 판단한다.
 * - 요청이 서버까지 못 가면 끊김(false), 서버가 무엇이든 대답하면 연결됨(true).
 * - 끊긴 동안에는 화면 맨 위 띠(OfflineBar)가 보이고, 15초마다 서버를 두드려 돌아왔는지 본다. */
import { useEffect, useState } from "react";

let online = true;
const subs = new Set<(v: boolean) => void>();

export function isOnline() {
  return online;
}

export function setOnline(v: boolean) {
  if (online === v) return;
  online = v;
  subs.forEach((f) => f(v));
}

/** 연결 상태가 바뀔 때마다 부른다. 돌려준 함수로 그만 듣기 */
export function onOnline(f: (v: boolean) => void) {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
}

export function useOnline() {
  const [v, setV] = useState(online);
  useEffect(() => onOnline(setV), []);
  return v;
}
