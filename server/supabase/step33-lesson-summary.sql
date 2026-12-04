-- 수업 듣기 웰디 2번: 수업 요약 (핵심·질문과 답·용어) (박사 승인 2026-12-04)
-- Supabase > SQL Editor 에 통째로 붙여넣고 Run. 여러 번 실행해도 안전합니다.
-- ⚠ 서버를 배포(main 병합)하기 전에 먼저 실행하세요.

-- 수업 한 번에 요약 하나. 수업 기록(받아쓴 글)이 보관 기간이 지나 지워져도 요약은 남는다.
create table if not exists public.lesson_summaries (
  id uuid primary key default gen_random_uuid(),
  lesson_id uuid unique references public.lessons(id) on delete set null,
  course_id uuid not null references public.courses(id) on delete cascade,
  teacher_id uuid references public.users(id) on delete set null,
  lesson_at timestamptz not null default now(),   -- 수업을 시작한 때
  title text not null default '',
  content jsonb not null default '{}'::jsonb,     -- {points:[], qa:[{q,a}], terms:[{term,meaning}]}
  translations jsonb not null default '{}'::jsonb, -- {en:{title,points,qa,terms}, ...} 교육생이 처음 열 때 만든다
  status text not null default 'draft' check (status in ('draft', 'sent')),
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists lesson_summaries_course on public.lesson_summaries (course_id, lesson_at desc);

-- 앱(휴대폰)이 직접 읽지 못하게 잠그고, 서버(비밀 키)만 사용
alter table public.lesson_summaries enable row level security;
grant select, insert, update, delete on public.lesson_summaries to service_role;

-- 확인: 0 이 나오면 성공
select count(*) as lesson_summaries from public.lesson_summaries;
