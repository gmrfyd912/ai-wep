/**
 * 화면이 스크롤되는 중인지 알림 (점검 디1): 떠 있는 웰디가 스크롤하는 동안 옆으로 비켜서
 * 오른쪽 끝 내용(점수·단추·단위)을 가리지 않게 한다. Screen(ui.tsx)이 알려 준다.
 */
type Fn = (moving: boolean) => void;
const fns = new Set<Fn>();
let timer: ReturnType<typeof setTimeout> | null = null;
let moving = false;

/** 스크롤이 일어날 때마다 부름. 멈추고 1.2초 뒤 다시 나옴 */
export function noteScroll() {
  if (!moving) {
    moving = true;
    fns.forEach((f) => f(true));
  }
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    moving = false;
    fns.forEach((f) => f(false));
  }, 1200);
}

export function onScrolling(f: Fn) {
  fns.add(f);
  return () => {
    fns.delete(f);
  };
}
