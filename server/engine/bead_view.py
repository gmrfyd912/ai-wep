"""비드 찾는 AI에게 보여 줄 사진 만들기 (2026-12-24 원인 조사).

같은 사진을 한 가지씩만 바꿔 물어본 결과:
- 비드가 사진에서 가로로 누우면 AI가 놓치거나 일부만 찾는다. 세로로 세우면 찾는다 (가장 큰 원인).
- 그림자 안에 번진 초록 레이저 빛도 방해한다. 레이저를 지우고 둘레 밝기·색을 고르게 하면 더 찾는다.
윤곽만 이 사진에서 받고, 폭·높이는 원래 사진에서 잰다.
"""
import cv2
import numpy as np

from . import laser_height

BG_MM = 40.0     # 둘레 밝기를 구하는 창 (비드 폭의 두 배보다 넓게: 비드 자체는 지워지지 않는다)
MAX_GAIN = 5.0


def even_light(img, px_mm):
    """그림자·번진 초록 빛처럼 넓게 깔린 밝기·색 차이를 고르게 (B·G·R 따로, 비드보다 넓은 창의 가운뎃값으로 나눔).
    img 를 바로 고친다."""
    h, w = img.shape[:2]
    s = min(1.0, 500.0 / max(h, w))
    small = cv2.resize(img, None, fx=s, fy=s, interpolation=cv2.INTER_AREA)
    k = int(np.clip(px_mm * BG_MM * s, 3, 255)) | 1
    bg = [cv2.GaussianBlur(cv2.medianBlur(small[..., i], k).astype(np.float32), (0, 0), max(px_mm * 3 * s, 0.5))
          for i in range(3)]
    target = float(np.percentile(np.maximum(np.maximum(bg[0], bg[1]), bg[2]), 75))
    for i in range(3):
        g = np.clip(target / np.maximum(bg[i], 8.0), 0.5, MAX_GAIN).astype(np.float32)
        g = cv2.resize(g, (w, h), interpolation=cv2.INTER_LINEAR)
        img[..., i] = cv2.multiply(img[..., i], g, dtype=cv2.CV_8U)
    return img


def laser_free(img, px_mm, max_side):
    """레이저 사진 → 보낼 크기로 줄여 레이저를 지우고 밝기를 고르게 한 사진. 반환 (사진, 줄인 비율, 레이저가 가로 선인지)."""
    s = min(1.0, max_side / max(img.shape[:2]))
    small = img if s == 1.0 else cv2.resize(img, (round(img.shape[1] * s), round(img.shape[0] * s)), interpolation=cv2.INTER_AREA)
    clean, hor = laser_height.remove_laser_dir(small)
    return even_light(clean, px_mm * s), s, hor


def turn(img, quarter):
    """시계 방향으로 90° × quarter 돌린 사진과, 그 사진의 좌표를 돌리기 전 좌표로 되돌리는 함수."""
    h, w = img.shape[:2]
    q = quarter % 4
    if q == 0:
        return img, lambda p: p
    if q == 1:
        return cv2.rotate(img, cv2.ROTATE_90_CLOCKWISE), lambda p: np.stack([p[:, 1], h - p[:, 0]], 1)
    if q == 2:
        return cv2.rotate(img, cv2.ROTATE_180), lambda p: np.stack([w - p[:, 0], h - p[:, 1]], 1)
    return cv2.rotate(img, cv2.ROTATE_90_COUNTERCLOCKWISE), lambda p: np.stack([w - p[:, 1], p[:, 0]], 1)
