-- 교사용 "헷갈린 것 보고" (박사 승인 2026-12-05)
-- Supabase > SQL Editor 에 통째로 붙여넣고 Run. 여러 번 실행해도 안전합니다.
-- ⚠ 서버를 배포(main 병합)하기 전에 먼저 실행하세요. (step35-lesson-quiz.sql 을 먼저 실행해 두어야 합니다)

-- 수업마다 하나: 웰디가 묶은 주제. 수업 기록이 보관 기간이 지나 지워져도 남는다 (그래서 lessons 에 묶지 않음)
create table if not exists public.lesson_reports (
  lesson_id uuid primary key,
  course_id uuid not null references public.courses(id) on delete cascade,
  summary_id uuid,
  title text not null default '',
  lesson_at timestamptz,
  content jsonb not null default '{}'::jsonb,     -- {"topics":[{"title","tip","items":[근거 열쇠]}]}
  stats jsonb not null default '{}'::jsonb,       -- 만든 때의 자료 수 (새 자료가 생겼는지 볼 때 쓴다)
  snapshot jsonb not null default '{}'::jsonb,    -- 만든 때 교사에게 보여 준 모습 (수업 기록이 지워진 뒤에 이것을 보여 준다)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists lesson_reports_course on public.lesson_reports (course_id, lesson_at desc);

-- 교사가 교육생에게 보내는 보충 설명 (헷갈린 주제 하나에 하나)
create table if not exists public.lesson_notes (
  id uuid primary key default gen_random_uuid(),
  lesson_id uuid,
  course_id uuid not null references public.courses(id) on delete cascade,
  teacher_id uuid references public.users(id) on delete set null,
  topic_index int,                                -- 보고의 몇 번째 주제인지 (보고를 다시 정리하면 비워진다)
  title text not null default '',                 -- 헷갈린 내용
  lesson_title text not null default '',          -- 어느 수업인지
  body text not null default '',
  translations jsonb not null default '{}'::jsonb,
  status text not null default 'draft',           -- draft / sent
  sent_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists lesson_notes_course on public.lesson_notes (course_id, sent_at desc);
create index if not exists lesson_notes_lesson on public.lesson_notes (lesson_id);

-- 반마다 하나: 최근 7일 동안 여러 수업에 걸쳐 헷갈린 것
create table if not exists public.lesson_week_reports (
  course_id uuid primary key references public.courses(id) on delete cascade,
  content jsonb not null default '{}'::jsonb,
  stats jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- 앱(휴대폰)이 직접 읽지 못하게 잠그고, 서버(비밀 키)만 사용
alter table public.lesson_reports enable row level security;
alter table public.lesson_notes enable row level security;
alter table public.lesson_week_reports enable row level security;
grant select, insert, update, delete on public.lesson_reports, public.lesson_notes, public.lesson_week_reports to service_role;

-- 확인: 0 이 세 번 나오면 성공
select (select count(*) from public.lesson_reports) as lesson_reports,
       (select count(*) from public.lesson_notes) as lesson_notes,
       (select count(*) from public.lesson_week_reports) as lesson_week_reports;
