-- AI W.E.P 평가 E4: 앱으로 시험 보기 (입장 코드·남은 시간·자동 저장·제출·앱 나가기 기록·교사 감독) (박사 승인 2026-11-29)
-- Supabase > SQL Editor 에 통째로 붙여넣고 Run. 여러 번 실행해도 안전합니다.
-- (step26-exam-paper.sql 다음에)
-- ⚠ 서버를 배포(main 병합)하기 전에 먼저 실행하세요.

-- 시험: 앱 응시 상태 (closed 시작 전 / open 응시 중 / ended 끝남), 입장 코드 4자리, 시작·끝 시각 (서버 시간)
alter table public.exams add column if not exists app_status text not null default 'closed';
alter table public.exams drop constraint if exists exams_app_status_check;
alter table public.exams add constraint exams_app_status_check check (app_status in ('closed', 'open', 'ended'));
alter table public.exams add column if not exists app_code text;
alter table public.exams add column if not exists app_started_at timestamptz;
alter table public.exams add column if not exists app_ends_at timestamptz;

-- 교육생 결과: 앱 응시 시작·제출 시각, 앱 나간 횟수·기록, 마지막 저장 시각
alter table public.exam_results add column if not exists started_at timestamptz;
alter table public.exam_results add column if not exists submitted_at timestamptz;
alter table public.exam_results add column if not exists leaves integer not null default 0;
alter table public.exam_results add column if not exists events jsonb not null default '[]'::jsonb;
alter table public.exam_results add column if not exists seen_at timestamptz;

-- 확인: 시험 수가 나오면 성공
select count(*) as exams, count(*) filter (where app_status = 'closed') as app_closed from public.exams;
