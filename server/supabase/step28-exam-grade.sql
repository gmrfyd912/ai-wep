-- AI W.E.P 평가 E5: 채점·결과 공개·성적표 (서술형 AI 예비 채점, 교육생 결과 공개) (박사 승인 2026-11-30)
-- Supabase > SQL Editor 에 통째로 붙여넣고 Run. 여러 번 실행해도 안전합니다.
-- (step27-exam-app.sql 다음에)
-- ⚠ 서버를 배포(main 병합)하기 전에 먼저 실행하세요.

-- 시험: 교육생에게 결과 공개 여부, 서술형 AI 예비 채점 진행 상태
alter table public.exams add column if not exists results_open boolean not null default false;
alter table public.exams add column if not exists results_opened_at timestamptz;
alter table public.exams add column if not exists ai_mark_status text not null default 'idle';   -- idle / running / done
alter table public.exams add column if not exists ai_mark_done integer not null default 0;
alter table public.exams add column if not exists ai_mark_total integer not null default 0;
alter table public.exams add column if not exists ai_mark_error text not null default '';

-- 교육생 결과: 서술형 AI 예비 점수 {문항 id: {score, reason}} (교사가 확정하기 전까지는 참고용)
alter table public.exam_results add column if not exists ai_marks jsonb not null default '{}'::jsonb;

-- 확인: 시험 수가 나오면 성공
select count(*) as exams, count(*) filter (where results_open) as results_open from public.exams;
