"""비드 가장자리 다시 찾기.
Roboflow 윤곽은 계단 모양으로 거칠고 바깥으로 번지는 경우가 많아, 1mm마다 비드에 수직인
밝기 단면을 원본 사진(고해상도)에서 읽어 가장 뚜렷한 밝기 변화 위치를 새 가장자리로 삼는다.
2026-11-23 실측 21장 검증: 평균 오차 1.5mm → 1.1mm, ±1mm 이내 21/54 → 34/54곳.
2026-12-24: 비드 안쪽의 물결·반사·패스 경계가 진짜 가장자리(토우)보다 밝기 변화가 커서, 안쪽으로 최대 3.5mm까지
들어가 잡는 일이 있었다(끝 쪽에서 특히). 그래서 진짜 가장자리가 있을 법한 자리에서 멀수록 밝기 변화를 작게 쳐준다."""
import cv2
import numpy as np

from . import rectify


def _gauss1d(a, sigma):
    r = int(3 * sigma + 0.5)
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2)
    k /= k.sum()
    pad = np.pad(a, ((0, 0), (r, r)), mode="edge")
    return np.apply_along_axis(lambda v: np.convolve(v, k, mode="valid"), 1, pad)


def _median(a, w):
    p = np.pad(a, w // 2, mode="edge")
    return np.median(np.lib.stride_tricks.sliding_window_view(p, w), axis=1)[:len(a)]


def refine_stations(gray, H, to_plane, st, cfg):
    """st: (pos_mm, width_mm, center_mm) 배열. H: 원본 px -> 보정 px.
    to_plane(pos, off): 비드 좌표 → 보정 평면 mm. 마지막 칸이 1인 배열을 주면 (..., 2) 로 한꺼번에 돌려준다.
    반환: 폭·중심을 새 가장자리로 바꾼 배열."""
    k = cfg.px_per_mm
    Hi = np.linalg.inv(H)
    pos, w, cen = st[:, 0], st[:, 1], st[:, 2]
    inner, outer = cfg.edge_band_inner_mm, cfg.edge_band_outer_mm
    half = w.max() / 2 + outer + 2.0
    step = 1.0 / k
    offs = np.arange(-half, half + 1e-9, step)
    along = np.linspace(-0.5, 0.5, 5)  # 비드 방향 ±0.5mm 평균으로 잡음 줄이기
    # 점마다 따로 부르지 않고 한 번에 (점 약 21만 개, 2026-12-24 분석 시간 줄이기: 계산 순서가 같아 값도 똑같다)
    pts = to_plane((pos[:, None] + along).reshape(-1, 1, 1),
                   np.repeat(cen[:, None] + offs, len(along), axis=0)[..., None]) * k
    src = rectify.transform_points(Hi, pts.reshape(-1, 2)).reshape(pts.shape).astype(np.float32)
    # 읽을 곳(비드 둘레)만 잘라서 실수로 바꾼다 (서버 512MB, 2026-12-23): 사진 전체를 실수로 바꾸면 4000px에서 약 48MB.
    # 자른 칸만큼 좌표를 정수로 옮길 뿐이라 읽는 값은 전체 사진에서 읽을 때와 똑같다.
    gray = np.asarray(gray)
    hh, ww = gray.shape[:2]
    x0 = y0 = 0
    x1, y1 = ww, hh
    if np.isfinite(src).all():
        x0 = int(max(0, min(ww, np.floor(src[..., 0].min()) - 2)))
        x1 = int(max(0, min(ww, np.ceil(src[..., 0].max()) + 3)))
        y0 = int(max(0, min(hh, np.floor(src[..., 1].min()) - 2)))
        y1 = int(max(0, min(hh, np.ceil(src[..., 1].max()) + 3)))
    if x1 - x0 >= 2 and y1 - y0 >= 2 and (x0, y0, x1, y1) != (0, 0, ww, hh):
        sub = gray[y0:y1, x0:x1].astype(np.float32)
        v = cv2.remap(sub, src[..., 0] - np.float32(x0), src[..., 1] - np.float32(y0), cv2.INTER_LINEAR,
                      borderMode=cv2.BORDER_CONSTANT, borderValue=0)
        del sub
    else:
        v = cv2.remap(gray.astype(np.float32), src[..., 0], src[..., 1], cv2.INTER_LINEAR)
    prof = v.reshape(len(pos), len(along), len(offs)).mean(1)
    f = np.abs(np.gradient(_gauss1d(prof, 0.3 * k), axis=1))  # 0.3mm 평활 후 밝기 기울기

    def pick(m, inside):
        """찾을 구간 m 안에서 가장 뚜렷한 자리. inside: AI 윤곽에서 안쪽으로 들어간 거리(mm)."""
        g = f[i][m]
        if cfg.edge_expect_sigma_mm > 0:
            g = g * np.exp(-0.5 * ((inside - cfg.edge_expect_in_mm) / cfg.edge_expect_sigma_mm) ** 2)
        return offs[m][np.argmax(g)]

    tops, bots = [], []
    for i in range(len(pos)):
        t0, b0 = -w[i] / 2, w[i] / 2
        mt = (offs >= t0 - outer) & (offs <= t0 + inner)
        mb = (offs >= b0 - inner) & (offs <= b0 + outer)
        tops.append(pick(mt, offs[mt] - t0) if mt.any() else t0)
        bots.append(pick(mb, b0 - offs[mb]) if mb.any() else b0)
    mw = cfg.edge_median_stations
    tops, bots = _median(np.array(tops), mw), _median(np.array(bots), mw)
    out = st.copy()
    out[:, 1] = np.maximum(bots - tops, 0.1)
    out[:, 2] = cen + (tops + bots) / 2
    return out
