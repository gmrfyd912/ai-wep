# 자료 정기 백업 (구글 드라이브)

매일 새벽 3시(한국) GitHub Actions(`.github/workflows/backup.yml`)가 Supabase의 **모든 표**와 **새로 생긴 사진**을
비밀번호로 잠가(7z, 파일 이름까지 숨김) 박사 구글 드라이브의 `AI-WEP-백업` 폴더에 넣습니다.
일요일 새벽 5시에는 가장 최근 백업을 내려받아 실제로 열어 보는 **되살리기 시험**을 합니다.
결과는 관리자 첫 화면 맨 아래 "자료 백업" 칸에 보이고, 실패하면 관리자 홈 "확인할 일"에 카드가 뜹니다.

| 드라이브 안 | 내용 | 보관 |
|---|---|---|
| `db/db-날짜.7z` | 그날의 모든 표 (표마다 JSON 하나 + `_counts.json` 줄 수) | 최근 14일 매일, 8주 안 일요일 것, 12개월 안 매달 첫 것 |
| `photos/photos-날짜.7z` | 그날 새로 생긴 사진만 (첫날은 전부) | 계속 보관 |
| `photos/manifest.json` | 이미 백업한 사진 목록 | — |

비용 0원 (공개 저장소의 GitHub Actions는 무료, 구글 드라이브 무료 15GB 안). 관리자 칸에서 드라이브 남은 공간을 볼 수 있어요.

## 처음 한 번 설정 (박사, 약 10분)

1. **SQL 실행**: Supabase › SQL Editor에 `server/supabase/step41-backup-log.sql`을 붙여넣고 Run.
2. **구글 드라이브 연결** (윈도우 PC):
   1. https://rclone.org/downloads/ 에서 Windows `Intel/AMD - 64 Bit` zip을 받아 압축을 풉니다 (예: `E:\rclone`).
   2. 그 폴더를 열고 위쪽 주소창에 `cmd` 입력 후 엔터 → 검은 창이 열립니다.
   3. `rclone config create gdrive drive scope=drive.file` 입력 후 엔터 → 브라우저가 열리면 박사 구글 계정으로 로그인 → 허용 → "Success!"가 보이면 검은 창으로 돌아옵니다.
      (`drive.file` = 이 프로그램이 만든 파일만 볼 수 있음. 박사의 다른 드라이브 파일은 못 봅니다.)
   4. `rclone config show gdrive` 입력 후 엔터 → `[gdrive]`부터 `token = {...}` 줄 끝까지 전부 복사합니다.
3. **비밀 값 4개 넣기**: https://github.com/gmrfyd912/ai-wep/settings/secrets/actions › New repository secret
   - `RCLONE_CONF`: 2-4에서 복사한 글 전체
   - `SUPABASE_URL`, `SUPABASE_SECRET_KEY`: Render › ai-wep-server › Environment에 있는 값 그대로
   - `BACKUP_PASSWORD`: 새로 정하는 백업 비밀번호. **종이에 적어 따로 보관**하세요. 잊으면 백업을 열 수 없습니다.
   (비밀 값은 공개 저장소에서도 다른 사람에게 보이지 않습니다. 채팅에는 붙여넣지 마세요.)
4. **지금 한 번 해 보기**: https://github.com/gmrfyd912/ai-wep/actions/workflows/backup.yml › Run workflow › 초록 단추.
   몇 분 뒤 구글 드라이브에 `AI-WEP-백업` 폴더가 생기고, 관리자 첫 화면에 "백업 성공"이 보이면 끝.

## 백업 직접 열어 보기
구글 드라이브에서 `db-날짜.7z`를 내려받아 7-Zip(https://www.7-zip.org)으로 열고 백업 비밀번호를 넣으면 표마다 JSON 파일이 보입니다.

## 되살리기 (사고가 났을 때)
Claude에게 "○월 ○일 백업으로 되살려줘"라고 하면 됩니다. 전체, 표 하나(`--table`), 한 사람 기록만(`--user`) 고를 수 있어요.
직접 할 때는 `tools/backup/restore.py` 맨 위 설명대로. 같은 id의 줄은 백업 내용으로 덮어쓰고, 백업 뒤 새로 생긴 줄은 그대로 둡니다.

## 알아 둘 점
- 이 저장소는 공개라 Actions 실행 기록을 누구나 볼 수 있어, 스크립트는 **숫자만** 찍습니다.
- GitHub는 저장소에 60일 동안 아무 변화가 없으면 예약 실행을 멈춥니다. 관리자 칸에 "백업이 멈췄어요"가 뜨면 Actions › backup › Enable workflow.
- 구글 연결이 풀리면(비밀번호 변경 등) 2번만 다시 하고 `RCLONE_CONF`를 새 값으로 바꾸면 됩니다.
