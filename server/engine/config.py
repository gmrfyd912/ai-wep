"""분석 엔진 설정. 값은 환경 변수로 덮어쓸 수 있다 (키는 절대 코드에 넣지 않는다)."""
import os
from dataclasses import dataclass, field


def _env(name, default, cast=str):
    v = os.environ.get(name)
    return cast(v) if v not in (None, "") else default


# 비드·결함 찾는 AI 모델. 모델마다 맞춰 둔 값이 달라서 함께 묶어 둔다 (예전 모델로 되돌릴 때는 이름 하나만 바꾸면 된다:
# 환경 변수 AIWEP_ROBOFLOW_MODEL = ai_welding_inspection/4).
# - class_confidence: 결함 이름별 확신 기준(%) (이름에 이 글자가 들어 있으면). 없으면 roboflow_confidence.
#   새 모델 값은 시험용이 아니라 검증용 사진으로 정했다 (2026-12-26).
# - edge_expect_in_mm: 진짜 가장자리가 AI 윤곽에서 안쪽으로 몇 mm 인지 ('사진 분석 시험'의 AI 윤곽 치우침의 절반).
OLD_MODEL = "ai_welding_inspection/4"
NEW_MODEL = "s-workspace-24vsi/ai-wep-new-1-rfdetr-seg-2xlarge-t1"  # 2026-12-26 1차 학습 (사진 495장, 새 프로젝트 ai-wep-new)
DEFAULT_MODEL = NEW_MODEL
# 이면 사진은 예전 모델로: 새 모델은 이면 비드 둘레의 검게 탄 띠까지 비드로 본다 (이면 시편 폭 11mm 를 34mm 로, 2026-12-26 시험).
# 이면 사진을 더 학습시킨 뒤 다시 시험해서 정한다.
BACK_MODEL = OLD_MODEL
# 이면에서 BACK_MODEL 이 비드를 하나도 못 찾았을 때만 한 번 더 묻는 모델 (2026-12-27 2차 학습, 사진 620장. 박사 "고쳐서 적용해").
# 2차 모델은 결함 찾기가 1차보다 나빠 정면에는 쓰지 않고, 탄 이면은 넓게 봐서 먼저 묻지도 않는다. 빈 글자로 두면 다시 묻지 않는다.
SECOND_MODEL = "s-workspace-24vsi/ai-wep-new-2-rfdetr-seg-2xlarge-t1"
BACK_SECOND_MODEL = SECOND_MODEL
MODEL_VALUES = {
    OLD_MODEL: {"edge_expect_in_mm": 0.7, "class_confidence": {}},
    NEW_MODEL: {"edge_expect_in_mm": 0.15, "class_confidence": {"porosity": 30, "overlap": 30}},
    SECOND_MODEL: {"edge_expect_in_mm": 0.15, "class_confidence": {"porosity": 30, "overlap": 30}},
}


@dataclass
class Config:
    # 아루코 마커: 한 종류로 고정 (사전 이름은 cv2.aruco.DICT_* 에서 DICT_ 뒤 부분)
    marker_dict: str = field(default_factory=lambda: _env("AIWEP_MARKER_DICT", "AIWEP_LEGACY"))
    marker_id: int = field(default_factory=lambda: _env("AIWEP_MARKER_ID", 0, int))
    # 마커 검은 사각형 한 변의 실제 길이(mm). 인쇄 후 캘리퍼스로 잰 값을 넣는다.
    marker_size_mm: float = field(default_factory=lambda: _env("AIWEP_MARKER_SIZE_MM", 30.0, float))
    # 정면 보정 해상도: 1 px = 0.1 mm
    px_per_mm: float = 10.0
    # Roboflow
    roboflow_model: str = field(default_factory=lambda: _env("AIWEP_ROBOFLOW_MODEL", DEFAULT_MODEL))
    roboflow_url: str = "https://detect.roboflow.com"
    roboflow_confidence: int = 40  # %
    second_model: str = ""   # 비드를 못 찾았을 때만 한 번 더 묻는 모델 (빈 글자 = 안 물음)
    class_confidence: dict = None  # 결함 이름별 확신 기준(%). None 이면 MODEL_VALUES 에서
    roboflow_overlap: int = 30  # %
    roboflow_max_side: int = 2048  # 업로드 시 긴 변 최대 px
    # 비드로 볼 클래스 이름(소문자 비교, 부분 일치)
    bead_class_keywords: tuple = ("bead", "weld")
    # 무시할 클래스 (모델이 찾는 기준 마커 등)
    ignore_class_keywords: tuple = ("marker",)
    # 길이(선) 형태로 크기를 재는 결함 클래스 키워드
    linear_defect_keywords: tuple = ("crack", "undercut", "overlap")
    # 폭 측정 간격(mm)과 검사에서 제외할 양 끝 길이(mm). 2026-11-21 박사 결정: 양 끝 10mm 제외
    # (선급 육안검사는 15mm). 폭·최소·최대·편차·직진도·결함 개수 모두 가운데 구간만 사용.
    width_step_mm: float = 1.0
    end_trim_mm: float = 10.0
    # 가장자리 다시 찾기 (engine/edges.py): Roboflow 가장자리 기준 안쪽/바깥쪽 탐색 폭(mm)
    edge_refine: bool = True
    edge_band_inner_mm: float = 3.5
    edge_band_outer_mm: float = 1.0
    edge_median_stations: int = 7
    # 진짜 가장자리가 있을 법한 자리 (2026-12-24): AI 윤곽은 실측보다 조금 바깥에 있다. 예전 모델은 한쪽에 약 0.7mm
    # (시편 7개 폭 +1.4mm), 새 모델은 약 0.15mm(폭 +0.3mm). 그 자리에서 멀수록 밝기 변화를 덜 쳐준다. sigma 가 0이면 끔.
    # ⚠ AI 모델을 새로 학습하면 '사진 분석 시험'의 AI 윤곽 치우침을 보고 MODEL_VALUES 에 새 줄을 넣는다.
    edge_expect_in_mm: float = None
    edge_expect_sigma_mm: float = 1.5
    # 판 끝에서 재기 (engine/plate_ends.py, 2026-12-24): 비드가 보조판까지 이어지면 '양 끝 10mm'를 비드 끝이 아니라 판 끝에서 센다.
    # 판 끝을 확실히 못 찾은 쪽은 지금까지처럼 비드 끝에서. 평판 맞대기만.
    plate_end: bool = True
    plate_end_min_score: float = 9.5      # 이 점수보다 흐린 선은 판 끝으로 받지 않는다 (판 안쪽 글씨·그림자·레이저의 가장 큰 점수 9.4)
    plate_end_min_mm: float = 4.0         # 비드가 판 밖으로 이만큼 넘게 나갔을 때만 (찾기 오차보다 작으면 그대로)
    plate_end_min_zone_mm: float = 50.0   # 남는 검사 구간이 이보다 짧아지면 쓰지 않는다
    # 비드를 못 찾으면 마커 주변을 잘라 다시 찾기 (멀리서 찍어 비드가 작게 나온 사진용)
    crop_retry: bool = True
    crop_half_markers: float = 4.0  # 자를 범위: 마커 중심에서 마커 한 변 × 이 값 (반폭)
    # 평판에서 비드를 세워 다시 묻기 (engine/bead_view.py, 2026-12-24): 비드가 가로로 누운 사진은 AI가 잘 놓친다
    upright: bool = True
    laser_view_side: int = 1536      # 레이저 지운 사진의 긴 변 px
    turn_sure: float = 0.6           # 돌려서 찾은 비드가 이보다 덜 확실하면 마커 둘레 자르기도 물어 더 확실한 쪽을 쓴다
    min_laser_cover: float = 0.9    # 윤곽이 레이저 선 구간을 이보다 적게 덮으면 '일부만 찾음'으로 보고 한 번 더 묻는다
    # 폭 평균: 가장 큰 값·가장 작은 값을 각각 이 비율(%)만큼 빼고 평균 (절사평균)
    width_trim_percent: float = 10.0
    # 보정 이미지에서 관심 영역 바깥 여백(mm)
    crop_margin_mm: float = 10.0
    # 사진 검사 (engine/photo_check.py, 2026-12-08 시험으로 정한 기준): 넘으면 '다시 찍기' 안내
    check_min_px_per_mm_ai: float = 1.6   # AI가 보는 크기(긴 변 640칸)에서 1mm가 이 칸 수보다 작으면 너무 멀리서 찍음
    check_max_side_ratio: float = 1.15    # 마커 네 변 길이 비율이 이보다 크면 많이 기울어짐
    check_min_sharpness: float = 2.4      # 마커 가장자리 날카로움이 이보다 작으면 흔들림
    check_max_glare_percent: float = 10.0  # 비드 안 하얗게 날아간 부분(%)이 이보다 크면 반사

    def __post_init__(self):
        v = MODEL_VALUES.get(self.roboflow_model) or MODEL_VALUES[DEFAULT_MODEL]
        if self.edge_expect_in_mm is None:
            self.edge_expect_in_mm = v["edge_expect_in_mm"]
        if self.class_confidence is None:
            self.class_confidence = dict(v["class_confidence"])

    def min_confidence(self, name):
        """이 이름의 답을 받아들이는 확신 기준 (0~1)."""
        c = name.lower()
        return next((v for k, v in self.class_confidence.items() if k in c), self.roboflow_confidence) / 100.0


def for_side(side):
    """한 면(front / back)을 분석할 때 쓰는 설정."""
    return Config(roboflow_model=BACK_MODEL, second_model=BACK_SECOND_MODEL) if side == "back" else Config()


def roboflow_key():
    key = os.environ.get("ROBOFLOW_API_KEY")
    if not key:
        raise RuntimeError("환경 변수 ROBOFLOW_API_KEY 가 없습니다.")
    return key
