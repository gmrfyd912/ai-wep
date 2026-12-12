"""웰디가 앱 사용법 질문에 답할 때 쓰는 '앱 화면 지도' (역할마다 보이는 화면만).

화면마다: id, 보는 역할, 앱 주소(route), 사용법 안내 이름(tour, 없으면 None), 짧은 설명(한국어).
AI 는 이 지도에 있는 것만 말하고, 대답과 가장 관계있는 화면 id 하나를 "screen" 으로 돌려준다.
서버는 그 id 가 그 사람 역할 지도에 있을 때만 [그 화면으로 가기]·[그 화면 안내 보기] 단추를 붙인다.
앱 화면이 바뀌면 여기도 같이 고친다.
"""
import re

S, T, F, A = "student", "teacher", "staff", "admin"
ALL = (S, T, F, A)

# (id, 역할들, route, tour, 설명)
SCREENS = [
    # ---- 교육생 아래 탭 5개 ----
    ("home", (S,), "/student", "student.home",
     "아래 탭 맨 왼쪽 '홈'. 맨 위 '확인할 일'(새 소식·할 일 모음), 평가 안내 카드, '오늘 할 일'(매일 문제·사진 분석·'웰디의 조선소' 할 일, "
     "끝나면 체크), 최근 실습 점수, 공부하던 교재 이어 보기, 수업 중이면 [수업 자막 보기] 단추."),
    ("theory", (S, T), "/student/theory", "student.theory",
     "아래 탭 두 번째 '이론'. 웰디에게 묻기, 오늘의 문제(매일 문제), 교재 보기(장·쪽 고르기), 돌발 OX·학습 보드·'웰디의 조선소' 카드, "
     "수업 요약, 지난 수업 자막."),
    ("upload", (S, T), "/student/upload", "student.upload",
     "아래 탭 가운데 큰 카메라 단추 '사진 분석'. (평가 기간이면 맨 위에서 평가를 고름) ① 사진 찍기: 평판·배관·필렛 촬영 그림 안내를 보고 "
     "[카메라로 촬영] 또는 [앨범에서 선택]으로 사진 1장 ② 용접 정보: 재료 형상(평판·배관)·공정(SMAW·GTAW·GMAW·FCAW)·자세 고르기 "
     "③ 맨 아래 [분석 시작]. 몇 초 뒤 비드 폭·직진도·결함과 AI 예비판정 점수가 나와요."),
    ("community", ALL, "/student/community", "student.community",
     "아래 탭 네 번째 '모두의 작품'. 위에서 [갤러리|랭킹]을 바꿔요. 갤러리는 다른 사람 용접 사진·점수에 반응·댓글, 위 칸으로 재료·자세 등 거르기. "
     "랭킹은 점수 순위(시상대, 내 순위는 맨 아래)."),
    ("records", (S, T), "/student/records", "student.records",
     "아래 탭 맨 오른쪽 '내 기록'. 지금까지 사진 분석 결과 목록과 점수 추세 그래프. 줄을 누르면 그 결과 화면."),
    # ---- 교육생·공통 화면 ----
    ("daily", (S, T, A), "/daily", None, "매일 문제(오늘의 문제). 홈 '오늘 할 일'이나 이론 탭 카드에서 들어가요. 매일 몇 문제 풀고 바로 채점."),
    ("book", (S, T, A), "/student/theory", "student.theory", "교재 보기. 이론 탭 '교재'에서 장을 고르면 쪽을 넘겨 보며 읽어요. 쪽을 확대할 수 있어요."),
    ("tutor", ALL, "/tutor", None,
     "웰디와 대화. 떠 있는 웰디 단추를 누르거나 '헤이 웰디'·'웰디야'라고 부르면 열려요. 말이나 글로 묻고, 교재 쪽 열기·문제 내 달라고 할 수 있어요."),
    ("game", (S, T, A), "/game", None,
     "'웰디의 조선소' 게임. 홈 '오늘 할 일'이나 이론 탭 카드에서 들어가요. 공부·실습을 하면 자원을 받아 조선소를 키워요."),
    ("popular", ALL, "/popular-questions", None,
     "웰디에게 많이 한 질문. 이론 탭 아래쪽이나 웰디 화면 '많이 한 질문 전체 보기'에서 들어가요. 최근 30일 많이 나온 질문 10위, "
     "위에서 전체·이론·실습·앱 사용 탭을 골라요. 누르면 웰디에게 바로 물어봐요. 누가 물었는지는 안 보여요."),
    ("inbox", ALL, "/inbox", None, "확인할 일 목록. 홈 맨 위 '확인할 일' 카드를 누르면 전체 목록, 체크해서 확인 처리하거나 [모두 확인]."),
    ("notifications", ALL, "/notifications", None, "알림 목록. 화면 위 종 모양 단추. 오늘 알림과 지난 알림."),
    ("captions", (S,), "/class-caption", None,
     "수업 자막. 선생님이 수업 듣기를 켜면 홈에 [수업 자막 보기]가 나와요. 내 언어로 크게, 한국어는 작게. 모르는 문장을 누르면 '이 부분 모르겠어요' 표시."),
    ("captions_past", (S, T, A), "/class-captions", None, "지난 수업 자막 다시 보기. 이론 탭 아래쪽 '지난 수업 자막'."),
    ("summaries", (S, T, A), "/lesson-summaries", None, "수업 요약 목록. 이론 탭 아래쪽 '수업 요약'. 요약을 열면 복습 문제도 풀 수 있어요."),
    ("my_assess", (S,), "/my-assess", None, "내 평가 결과. 홈의 평가 카드에서 들어가요."),
    ("live_ox", ALL, "/live-ox", None,
     "돌발 OX. 교육생은 선생님이 문제를 내면 화면에 자동으로 떠요. 교사·관리자는 이론 탭(또는 반 보드) '돌발 OX'에서 문제를 내고 결과를 봐요."),
    ("study_board", ALL, "/study-board", None, "학습 보드. 매일 문제·돌발 OX 참여율과 정답률, 순위."),
    ("settings", ALL, "/settings", None,
     "설정. 화면 위 오른쪽 톱니 단추. 프로필 사진·비밀번호 바꾸기, 언어, 글자 크게 보기, 헤이 웰디 듣기 켜기, 웰디 사용법 안내, 업데이트 확인, ver 번호."),
    ("guide_settings", ALL, "/settings/guide", None,
     "설정 › 웰디 사용법 안내. 안내 켜기/끄기, 소리로 읽어 주기, 화면별 안내 다시 보기, 웰디 말풍선 횟수. 화면 위 ? 단추는 지금 화면 안내를 처음부터."),
    ("language", ALL, "/language", None, "언어 바꾸기(한국어·영어·베트남어·태국어·필리핀어·우즈베크어·인도네시아어·스페인어). 설정 안에 있어요."),
    ("profile", ALL, "/settings/profile", None, "내 정보·프로필 사진 바꾸기. 설정 안에 있어요."),
    ("share_links", ALL, "/share-links", "student.share",
     "링크 공유. 설정 맨 위 '링크 공유'(교사·행정·관리자는 홈에도 단추). 앱 설치 페이지 주소(안드로이드 설치 파일·아이폰 웹 버전)를 "
     "카카오톡 등으로 보내기·복사하거나 [QR 크게 보기]로 다른 사람이 휴대폰 카메라로 찍게 해요. 교사·행정·관리자는 윈도우 투명 자막 프로그램 "
     "내려받기 주소와 교실 화면 자막 웹 주소도 있어요."),
    ("password", ALL, "/change-password", None, "비밀번호 바꾸기. 설정 안에 있어요."),
    ("privacy", ALL, "/settings/privacy", None,
     "개인정보처리방침·이용약관. 설정 › 개인정보처리방침(로그인 화면 맨 아래에도 있음). 내 동의 내역, 내 용접 사진 AI 학습 사용 켜기/끄기, "
     "[내 정보 내려받기](내 계정·사진·점수·기록을 파일 하나로), 방침·약관 전문, 웹에서 보기. 계정 삭제는 설정 › 내 정보 맨 아래."),
    ("attend", (S,), "/attend", "student.attend",
     "출석하기. 선생님이 출석을 받으면 홈 맨 위에 [출석하기] 카드가 나오고 휴대폰 알림도 와요. 칠판(선생님 화면·교실 자막 화면)의 번호 4자리를 넣어요. "
     "번호는 30초마다 바뀌어요. '웰디야 출석'이라고 말하고 번호를 말해도 돼요. 출석하면 '웰디의 조선소' 강판, 한 주 개근하면 보너스."),
    ("my_attendance", (S,), "/my-attendance", "student.myAttend",
     "내 출석 기록. 설정 › 내 출석 기록 (홈의 오늘 출석 줄을 눌러도 돼요). 달력에 출석·지각·결석·조퇴·공결, 이 달 출석률."),
    ("attend_take", (T, A), "/attend-take", None,
     "출석 받기. 반 보드 '출석 받기' 카드를 누르면 큰 번호 4자리(30초마다 바뀜)와 명단이 나와요. 교실 화면 자막 웹을 켜 두면 거기에도 번호가 떠요. "
     "10분 넘으면 지각, 30분 넘으면 마감(예시 값). 명단에서 이름을 눌러 출석·지각·결석·조퇴·공결로 고치고 사유를 적어요. [지금 마감하기]."),
    ("attendance", (T, F, A), "/attendance", None,
     "출석부. 반 보드 '출석부' 카드(행정은 홈 '출석부', 관리자는 보드 묶음). 과정·달을 고르면 이름 × 날짜 표, 출석률, 엑셀·PDF 내려받기."),
    ("cert", (S,), "/cert", None,
     "내 선급 시험. 선생님이 선급 시험(예: SB01 CS-FC-2G/3G)을 잡으면 홈에 D-day 카드가 나와요. 시험 조건(재질·공정·자세·두께·다음 검사 UT·파단), "
     "준비 상태(같은 공정·자세로 올린 연습 사진 최근 10장 중 선급 예비판정 통과 수, 자세마다·자주 나온 결함), 모의 기량평가 결과, 실제 결과, "
     "합격한 시험의 자격 범위(내 자격). 자세가 둘이면 하나라도 떨어지면 불합격이라 약한 자세를 더 연습해요. 설정 › 내 선급 시험."),
    ("cert_course", (T, F, A), "/cert-course", None,
     "선급 시험 관리. 반 보드 '선급 시험' 카드(행정은 홈, 관리자는 보드 묶음). 과정의 시험 목록, [시험 잡기](시험 종류·날짜·장소·기준 시간·응시자), "
     "시험을 누르면 응시자마다 준비 상태(준비됨·조금 더·도움 필요·사진 부족)·모의 기량평가([모의 시험 시작], 기준 시간은 보여 주기만)·"
     "결과 넣기(자세마다 합격·불합격, 떨어진 단계 육안·UT·파단·마크로, 결함), [남은 사람 모두 합격], 재시험 잡기, 엑셀·PDF."),
    ("portfolio", (S,), "/portfolio", None,
     "내 수료 포트폴리오. 취업할 때 회사에 내는 PDF(한국어·English). 할 수 있는 용접(공정·자세별 연습 횟수·최고 점수·선급 예비판정 통과율), "
     "합격한 선급 자격, 대표 작품 사진 4장([바꾸기]로 고르기, 기본은 자세마다 최고 점수 자동), 점수 변화, 평가 결과·출석률, 선생님 추천 한마디(확정된 것만). "
     "반 순위·틀린 문제는 안 들어가요. PDF의 QR을 회사가 찍으면 이름·과정·기간·자격만 보이는 확인 페이지가 열리고, 끌 수도 있어요. 설정 › 내 수료 포트폴리오, 또는 내 기록 맨 위."),
    ("portfolio_course", (T, F, A), "/portfolio-course", None,
     "수료 포트폴리오(교사·행정·관리자). 평가 관리의 [수료 포트폴리오](행정은 홈, 관리자는 보드 묶음). 과정을 고르면 교육생 목록과 추천 한마디 상태, "
     "반 전체 PDF(한국어·English ZIP). 교육생을 누르면 포트폴리오 보기, 대표 사진 바꾸기, 추천 한마디 쓰기([평가표 '강점' 가져오기]·[확정] 해야 PDF에 들어감, 영어는 AI가 옮김)."),
    # ---- 교사 ----
    ("teacher_home", (T,), "/teacher", None,
     "교사 아래 탭 맨 왼쪽 '반 보드'. 맡은 반 고르기, 수업 듣기 웰디 카드, 도움이 필요한 교육생, 돌발 OX·학습 보드, 평가 관리, 교육생 눌러 자세히 보기."),
    ("lesson", (T, A), "/lesson", None,
     "수업 듣기 웰디. 반 보드 '수업 듣기 웰디' 카드에서 시작. 휴대폰이 수업을 받아쓰고, 교실 화면 자막 코드·번역 자막을 띄우고, 끝나면 요약을 만들어 확인 후 보내요. "
     "듣는 중 '웰디야 돌발 OX 3문제 내줘'·'잠깐 멈춰'·'수업 끝' 음성 명령."),
    ("meeting", (T, F, A), "/meeting", None,
     "회의 듣기. 교사는 반 보드 '회의 듣기' 카드, 행정은 홈 '관리' 목록, 관리자는 '오늘' 묶음에서 시작. 회의 제목·장소·참석자는 시작 전이나 회의 중에 적어요. "
     "휴대폰이 회의를 받아쓰고, 끝나면 [회의 보고서 만들기]로 개요·참석자·안건별 논의·결정 사항·할 일(담당·기한)·다음 회의를 정리해요. 보고서는 고치기·PDF로 저장·글로 보내기. "
     "회의 중이나 끝난 뒤 받아쓴 글에서 틀린 말을 꾹 누르면 후보(소리 비슷한 말·AI 추천)를 고르거나 직접 써서 고쳐요. 고친 말은 회의 단어장에 모여요. "
     "회의를 연 사람만 보고, 지울 때까지 보관. 듣는 중 '웰디야 잠깐 멈춰'·'웰디야 회의 끝'."),
    ("assess", (T, A), "/assess", None, "평가 관리. 반 보드의 평가 관리 카드. 실습 평가·이론 시험 만들기, 점수, 최종 평가."),
    ("lesson_report", (T, A), "/lesson-report", None, "교사용 헷갈린 것 보고. 수업 뒤 교육생이 '모르겠어요' 표시한 곳과 웰디 질문을 주제별로 묶어 보여요. [복습 OX 내기]·[보충 설명 보내기]."),
    # ---- 행정 ----
    ("staff_home", (F,), "/staff", None, "행정 아래 탭 맨 왼쪽 '과정 보드'. 과정별 현황, 과정 관리·회원 관리·학습 보드로 가기."),
    # ---- 관리자 ----
    ("admin_home", (A,), "/admin", None,
     "관리자 첫 화면. 맨 위 현황 숫자 4개(가입 대기·오늘 분석·오늘 웰디 대화·신고된 문제), 아래에 묶음별 메뉴(오늘·보드·사람과 운영·이론·실습·게임·시스템)."),
    ("boards", (A,), "/boards", None, "과정 보드(모든 과정 현황)."),
    ("courses", (F, A), "/manage/courses", None, "과정 관리. 과정 만들기·기간·담임 정하기, 과정 끝내기."),
    ("members", (F, A), "/manage/members", None, "회원 관리. 가입 승인, 역할·과정 바꾸기, 비밀번호 초기화."),
    ("signup_settings", (A,), "/manage/signup-settings", None, "가입 방식 설정(승인 필요 여부 등)."),
    ("privacy_admin", (A,), "/manage/privacy", None, "개인정보 동의 현황. 아직 동의 안 한 사람, AI 학습 켬/끔 수, 수료 1년 지나 곧 자동 삭제될 수료생."),
    ("app_version", (A,), "/manage/app-version", None, "앱 버전 관리. 최소 설치본 번호, 새 앱 설치 안내."),
    ("push", (A,), "/manage/push", None, "휴대폰 알림 설정(돌발 OX·매일 문제 알림 켜기/끄기)."),
    ("lessons_settings", (A,), "/manage/lessons", None, "수업 듣기 웰디 설정(한도, 자막·번역 언어 수, 복습 문제 등 켜기/끄기)."),
    ("meetings_settings", (A,), "/manage/meetings", None, "회의 듣기 설정(켜기/끄기, 한 사람당 한 달 회의 시간 한도)과 회의 단어장(고친 말 목록 보기·고치기·지우기·더하기)."),
    ("costs", (A,), "/manage/costs", None, "비용 사용. 앱이 쓴 돈(AI 글쓰기·받아쓰기·비드 인식·고정비)을 일별·월별·연별로 쌓아 보여 주고, 한 줄을 누르면 항목별·기능별·사람별·과정별 내역. 월 예산 알림, 이번 달 예상, 무료 범위 남은 양, 엑셀·PDF, 요금표·환율 고치기."),
    ("glossary", (A,), "/manage/glossary", None, "용접 용어집. 용어를 언어별로 정해 두면 받아쓰기·번역에 쓰여요. AI로 채우기."),
    ("textbooks", (A,), "/manage/textbooks", None, "교재 관리. PDF 교재 올리기, 목차·쪽 번호 맞추기, 보여 줄 과정 고르기."),
    ("quiz_bank", (A,), "/manage/quiz", None, "문제 은행. 매일 문제·돌발 OX 문제 보기·고치기, 신고된 문제."),
    ("tutor_reports", (A,), "/manage/tutor-reports", None, "웰디 대화 관리. 교육생이 신고한 웰디 대답 확인."),
    ("tutor_checks", (A,), "/manage/tutor-checks", None, "웰디 점검. 웰디 대답 품질 점검."),
    ("criteria", (A,), "/manage/criteria", None, "검사·운영 설정(합격 점수, 하루 웰디 질문 수 등)."),
    ("rules", (A,), "/manage/rules", None, "선급규정 관리."),
    ("game_settings", (A,), "/manage/game", None, "'웰디의 조선소' 게임 설정."),
    ("game_grant", (A,), "/manage/game-grant", None, "'웰디의 조선소' 관리(자원 지급·레벨 맞추기)."),
    ("training", (A,), "/manage/training", None, "학습용 사진 받기(시스템)."),
    ("cert_settings", (A,), "/manage/cert", None,
     "선급 시험 설정. 켜기/끄기, 시험 종류 목록(Appendix 1 표 사진을 올리면 AI 가 읽고 확인 후 저장, 직접 넣기·고치기), 준비 상태 기준(최근 몇 장·준비됨 %·조금 더 %), "
     "기준 시간, D-7·3·1 알림, '웰디의 조선소' 합격 보상."),
    ("portfolio_settings", (A,), "/manage/portfolio", None,
     "수료 포트폴리오 설정. 켜기/끄기, 교육생이 직접 만들기, QR 진짜 확인 페이지, 교육기관 이름(PDF 머리)."),
    ("safety", (S,), "/safety", "student.safety",
     "안전 점검. 관리자가 켰을 때 홈에 '안전 점검' 카드가 나와요. 그날 처음 실습장에 들어갈 때 보호구를 착용 순서대로 하나씩 점검해요 "
     "(작업복·8인치 안전화·안전화 끈 묶기와 각반 → 이어플러그 → 용접두건 → 방진마스크 → 안전모 → 용접면 → 가죽앞치마 → 가죽팔토시 → 가죽용접장갑). "
     "오후에는 다시 점검하지 않지만 보호구는 꼭 착용해요. 원하면 보호구 사진 1장을 AI 가 확인해요(사진은 남지 않음). 이번 주 당번이면 "
     "아침 07:50 까지 창문 열기 사진, 실습장 투입 때 공기·산소·에틸렌(필요하면 알곤) 밸브 열기와 메인 전원 켜기, 끝나면 창문 닫기·밸브 잠그기·전원 내리기 사진. "
     "금요일 인수인계. [여기 위험해요] 신고. 매일 안전 OX 1문제와 '웰디의 조선소' 강판."),
    ("safety_course", (T, F, A), "/safety-course", "teacher.safety",
     "안전 점검 현황. 반 보드 '안전 점검' 카드(행정은 홈, 관리자는 보드 묶음). 실습장 창문·밸브·전원 열림/닫힘과 한 당번·시각·사진, "
     "이번 주·다음 주 당번, 보호구 점검 명단(교사가 대신 확인함 표시), [점검 독촉 알림], 위험 신고 확인·고침, 안전 점검표 엑셀·PDF, [반 명단·당번]."),
    ("safety_roster", (T, A), "/safety-roster", "teacher.safetyRoster",
     "반 명단·당번. 과정 시작 때 교육생 번호·이름을 엑셀·CSV 파일이나 사진(AI 가 읽음)으로 넣거나 직접 입력. 첫 당번 번호를 정하면 "
     "번호 순서로 2명씩 한 주씩 자동으로 돌아가요. 퇴교한 사람은 [퇴교]로 바꾸거나 지우면 빼고 이어져요."),
    ("safety_settings", (A,), "/manage/safety", "admin.safetySettings",
     "안전 점검 설정. 켜기/끄기(기본 꺼짐), 실습장 이름(4층·2층), 창문 열기·닫기 알림 시각(07:50·16:50), 보호구 항목 빼기·더하기, "
     "보호구 사진 AI, 점검 안 하면 실습 사진 막기(평가 사진은 안 막음), 매일 안전 OX와 '웰디의 조선소' 보상."),
    ("notices", (S, T, F, A), "/notices", "student.notices",
     "공지·일정. 관리자가 켰을 때 홈에 '공지·일정' 카드가 나와요. [공지] 탭: 새 공지·📌 고정 공지, 자기 언어로 자동 번역(한국어 원문도), "
     "[소리로 읽어 주기], 중요 공지는 [확인했어요]. [일정] 탭: 한 달 달력과 이번 주 목록(수업·실습, 평가·선급 시험(자동), 휴일·휴강·공휴일, 행사), "
     "이번 주 안전 당번. 하루 전 저녁·당일 아침 알림. 교사는 맡은 반에, 행정·관리자는 모두에게 [공지 쓰기]·[일정 넣기], "
     "쓴 사람은 읽은 사람 현황과 [안 읽은 사람에게 다시 알림]."),
    ("notice_settings", (A,), "/manage/notice", "admin.noticeSettings",
     "공지·일정 설정. 켜기/끄기(기본 꺼짐), 교사 공지 쓰기, 자동 번역, 한국 공휴일 표시, 휴일에 출석·안전 점검 알림 쉬기, "
     "일정 알림 시각(하루 전 18:00·당일 07:30), 중요 공지 안 읽은 사람 다음 날 08:00 다시 알림."),
    ("attend_settings", (A,), "/manage/attendance", "admin.attendSettings",
     "출석 체크 설정. 켜기/끄기, 지각·마감 분, 한 휴대폰 하루 한 사람, '웰디의 조선소' 출석 보상·개근 보너스."),
    ("feedback", (S, T, F, A), "/feedback", "student.feedback",
     "문의하기 (설정 › 문의하기, 관리자가 켰을 때). 위 탭 3개: [오류 문의] 앱이 안 되거나 오류가 날 때, [개선·건의] 바라는 점, "
     "[자주 묻는 질문] 앱 사용법 질문과 답. 목록은 '같은 문제'를 누른 사람이 많은 순, [나도 같은 문제]·[나도 원해요]·[나도 궁금했어요]. "
     "글쓰기: 어느 부분·제목·내용·스크린샷(필수 아님, 최대 3장), 앱 버전·화면·휴대폰 정보가 자동으로 붙음. 올리기 전에 비슷한 글을 보여 줌. "
     "상태: 확인 전 → 확인 → 수정 완료, 관리자 답·고친 내용은 자기 언어로, 고쳐지면 알림. 오류 안내 화면의 [이 오류 알리기]로도 바로 쓸 수 있음."),
    ("feedback_settings", (A,), "/manage/feedback", "admin.feedbackSettings",
     "문의하기 설정. 켜기/끄기(기본 꺼짐), 새 문의 알림, 매주 월요일 요약 알림, 자동 번역, 비슷한 글 찾기, 하루 글 수·스크린샷 수·보관 날 수, "
     "서버 오류 자동 모으기와 최근 7일 서버 오류 목록. 행정 관리자에게 '문의 관리' 권한을 주면 답·상태를 바꿀 수 있음."),
]

WELDY_CAN = (
    "WELDY (you) can: answer welding/safety/textbook questions with textbook pages, open a textbook page, give a quiz, "
    "explain things again more simply, and explain how to use this app. People call you by tapping the floating Weldy button "
    "or saying '헤이 웰디' or '웰디야' (voice wake-up must be turned on in 설정). During a conversation they can say "
    "'다시 말해줘', '천천히', or '끝' to finish. After you explain where a screen is, they can say '거기로 가 줘' "
    "(the app opens that screen) or '안내 보여 줘' (the app opens it with the step-by-step guide)."
)

ROLE_KO = {S: "교육생 (trainee)", T: "교사 (teacher)", F: "행정 (office staff)", A: "관리자 (admin)"}

_BY_ID = {s[0]: s for s in SCREENS}


def screens_for(role):
    return [s for s in SCREENS if role in s[1]]


def map_text(role):
    """AI 에게 줄 그 역할의 화면 지도 (한 줄에 화면 하나)."""
    lines = [f"- {sid}: {desc}" for sid, _, _, _, desc in screens_for(role)]
    return f"USER ROLE: {ROLE_KO.get(role, role)}\nAPP MAP (screens this user can open; id: how to get there and what it does):\n" + "\n".join(lines)


def go_for(role, sid):
    """AI 가 고른 화면 id → {"route", "tour", "id"} (그 역할에 없는 화면이면 None)."""
    s = _BY_ID.get(str(sid or "").strip())
    if not s or role not in s[1]:
        return None
    _, _, route, tour, _ = s
    if role == T and route.startswith("/student/"):  # 교사는 같은 탭이 /teacher/ 아래에 있다 (안내는 아직 교육생 것만)
        return {"id": s[0], "route": route.replace("/student/", "/teacher/", 1), "tour": None}
    if role in (F, A) and s[0] == "community":
        return {"id": s[0], "route": "/staff/community" if role == F else "/community", "tour": None}
    return {"id": s[0], "route": route, "tour": tour if role == S else None}


# 교재가 없거나 못 볼 때도 앱 사용법 질문이면 대답한다 (그 밖에는 예전처럼 '교재 없음')
APP_RE = re.compile(
    r"앱|어플|화면|탭|버튼|단추|메뉴|설정|어디|어떻게|사용법|쓰는\s*법|기능|할\s*수\s*있|뭐\s*(해|하|할)|알림|업로드|사진\s*분석|"
    r"갤러리|랭킹|기록|비밀번호|언어|자막|조선소|"
    r"\bapp\b|screen|button|setting|where|how (do|can|to)|menu|password|language",
    re.I,
)


def looks_app(text):
    return bool(APP_RE.search(text or ""))


APP_SYSTEM = """You are Weldy (웰디), a friendly helper inside a welding training app at a Korean vocational training institute.
Your reply is read aloud by a phone voice and shown as a subtitle.
Rules:
- Reply in {lang}. 2 to 5 short spoken sentences. No markdown, no lists, no emoji, no URLs.
- The user is asking how to use the app. Answer ONLY from the APP MAP below, step by step (where to tap, in order).
  Use the on-screen names in quotes as they appear (Korean names; you may add a short translation).
- Never invent screens, buttons or features. If the APP MAP does not have it, say it is not in the app yet.
- If the question is about welding itself, say the textbook is not open for them right now, so ask the teacher.
- Set "screen" to the ONE id from the APP MAP that best answers the question (the place they should go), or null.
{weldy}
{map}
Output format: first the spoken reply as plain text. Then a new line with exactly @@@ and then ONE JSON object:
@@@
{{"screen":null}}"""
