-- 수업 정리본 (교사용, 박사 승인 2026-12-22 "추천대로")
-- Supabase > SQL Editor 에 통째로 붙여넣고 Run. 여러 번 실행해도 안전합니다.
-- ⚠ 서버를 배포(main 병합)하기 전에 먼저 실행하세요.

-- 수업 한 번에 정리본 하나. 수업 기록(받아쓴 글)이 보관 기간이 지나 지워져도 정리본은 남는다.
create table if not exists public.lesson_full_notes (
  id uuid primary key default gen_random_uuid(),
  lesson_id uuid unique references public.lessons(id) on delete set null,
  course_id uuid not null references public.courses(id) on delete cascade,
  teacher_id uuid references public.users(id) on delete set null,   -- 수업을 한 교사
  lesson_at timestamptz not null default now(),   -- 수업을 시작한 때
  ended_at timestamptz,                           -- 수업이 끝난 때
  seconds int not null default 0,                 -- 수업 길이(초)
  title text not null default '',
  content jsonb not null default '{}'::jsonb,     -- {topics:[{title,points}], demo:[], qa:[{q,a}], terms:[{term,meaning}], homework}
  made_at timestamptz,                            -- AI가 만든 때
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists lesson_full_notes_course on public.lesson_full_notes (course_id, lesson_at desc);

-- 앱(휴대폰)이 직접 읽지 못하게 잠그고, 서버(비밀 키)만 사용
alter table public.lesson_full_notes enable row level security;
grant select, insert, update, delete on public.lesson_full_notes to service_role;

-- 확인: 0 이 나오면 성공
select count(*) as lesson_full_notes from public.lesson_full_notes;
