"""서버 메모리 재 보기 (박사 2026-12-15 "추천대로 넣어").

12-15 분석 중에 서버가 메모리(512MB)를 넘겨 두 번 꺼졌다. 어디서 늘어나는지 알려고
사진 분석마다 단계별 메모리를 기록의 result.timing.mem 에 남긴다 (새 SQL 없음, 결과는 그대로).
  {"start_mb", "end_mb", "peak_mb": 이번 분석 중 가장 컸던 값, "stages": {단계: 단계 끝 메모리},
   "n": 서버가 켜진 뒤 몇 번째 분석, "up_min": 켜진 지 몇 분}
UNTIL 이 지나면 저절로 멈춘다 (1주일, 예시). 다 모이면 박사님께 결과와 줄일 방법을 드린다.
"""
import datetime
import threading
import time

UNTIL = datetime.date(2026, 12, 31)   # 예시: 12-22까지 → 박사 12-23 "추천대로 해"로 12-31까지 연장
_T0 = time.time()
_lock = threading.Lock()
_count = {"n": 0}


def on():
    return datetime.date.today() <= UNTIL


def _status():
    """(지금 메모리 MB, 가장 컸던 메모리 MB). 리눅스가 아니면 (None, None)."""
    now = peak = None
    try:
        with open("/proc/self/status") as f:
            for line in f:
                if line.startswith("VmRSS:"):
                    now = round(int(line.split()[1]) / 1024)
                elif line.startswith("VmHWM:"):
                    peak = round(int(line.split()[1]) / 1024)
    except Exception:  # noqa: BLE001 - 못 재도 분석은 된다
        pass
    return now, peak


def _reset_peak():
    """가장 컸던 값을 지금 값으로 되돌린다 (이번 분석 안의 최댓값만 보려고). 안 되면 켜진 뒤 최댓값이 된다."""
    try:
        with open("/proc/self/clear_refs", "w") as f:
            f.write("5")
        return True
    except Exception:  # noqa: BLE001
        return False


class Meter:
    def __init__(self):
        self.ok = on()
        if not self.ok:
            return
        with _lock:
            _count["n"] += 1
            self.n = _count["n"]
        self.reset = _reset_peak()
        self.start, _ = _status()
        self.stages = {}
        print("[mem] 분석 시작", self.n, self.start, flush=True)   # 꺼지면 마지막 줄로 어디까지 갔는지 본다

    def stage_end(self, name):
        if self.ok and name:
            self.stages[name] = _status()[0]

    def result(self):
        if not self.ok:
            return None
        end, peak = _status()
        out = {"start_mb": self.start, "end_mb": end, "peak_mb": peak, "stages": dict(self.stages),
               "n": self.n, "up_min": round((time.time() - _T0) / 60)}
        if not self.reset:
            out["peak_since_start"] = True
        print("[mem]", out, flush=True)
        return out
