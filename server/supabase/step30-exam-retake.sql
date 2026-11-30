-- 평가 7단계: 재시험·시험 문제 번역 보기·끝난 문항을 문제 은행으로 보내기
-- Supabase SQL Editor 에 통째로 붙여넣고 Run. 여러 번 실행해도 괜찮아요.

-- 재시험: 원래 시험과 연결하고, 볼 수 있는 교육생만 targets 에 (비어 있으면 반 전체)
alter table public.exams add column if not exists retake_of uuid references public.exams(id) on delete set null;
alter table public.exams add column if not exists targets jsonb not null default '[]'::jsonb;
create index if not exists exams_retake_of on public.exams (retake_of);

-- 번역 보기: 시험마다 허용(기본 허용), 문항 번역은 언어별로 저장 {"vi": {"question": "", "choices": []}}
alter table public.exams add column if not exists allow_translate boolean not null default true;
alter table public.exam_questions add column if not exists translations jsonb not null default '{}'::jsonb;

-- 문제 은행으로 보낸 문항 (같은 문항을 두 번 보내지 않게)
alter table public.exam_questions add column if not exists exported_id uuid references public.quiz_questions(id) on delete set null;

-- 새 표는 없지만 혹시 빠졌을 때를 위해 서버 권한 다시 확인
grant select, insert, update, delete on public.exams, public.exam_questions, public.quiz_questions to service_role;

select count(*) as exams, count(*) filter (where retake_of is not null) as retakes from public.exams;
