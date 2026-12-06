-- 약한 와이파이 대비: 보낼 사진함 (박사 승인 2026-12-06)
-- Supabase > SQL Editor 에 통째로 붙여넣고 Run. 여러 번 실행해도 안전합니다.
-- ⚠ 서버를 배포(main 병합)하기 전에 먼저 실행하세요.

-- 휴대폰이 사진마다 붙이는 번호: 같은 번호가 다시 오면 새로 만들지 않고 이미 만든 결과를 돌려준다 (두 번 기록 막기)
alter table public.submissions add column if not exists job_id text;
create unique index if not exists submissions_user_job on public.submissions (user_id, job_id) where job_id is not null;

-- 휴대폰에 보관했다가 올린 사진: 찍은 시각, 평가 마감 뒤에 도착했는지 (교사 화면 "보관 후 늦게 도착")
alter table public.submissions add column if not exists taken_at timestamptz;
alter table public.submissions add column if not exists late_upload boolean not null default false;

-- 확인: 세 칸 이름이 나오면 성공
select column_name from information_schema.columns
 where table_schema = 'public' and table_name = 'submissions' and column_name in ('job_id', 'taken_at', 'late_upload');
