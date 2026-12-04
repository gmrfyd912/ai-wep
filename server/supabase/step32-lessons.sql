-- 수업 듣기 웰디 1번: 수업 기록 (받아쓴 글자만 저장, 녹음 파일은 저장하지 않음) (박사 승인 2026-12-04)
-- Supabase > SQL Editor 에 통째로 붙여넣고 Run. 여러 번 실행해도 안전합니다.
-- ⚠ 서버를 배포(main 병합)하기 전에 먼저 실행하세요.

-- 수업 한 번에 한 줄
create table if not exists public.lessons (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  teacher_id uuid references public.users(id) on delete set null,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  last_at timestamptz not null default now(),   -- 마지막으로 글자·신호가 온 때 (앱이 꺼졌는지 알기)
  seconds int not null default 0,               -- 실제로 들은 시간(초). 잠깐 멈춘 시간은 뺌
  line_count int not null default 0,
  status text not null default 'live' check (status in ('live', 'ended'))
);
create index if not exists lessons_course on public.lessons (course_id, started_at desc);
create index if not exists lessons_teacher_live on public.lessons (teacher_id) where status = 'live';

-- 받아쓴 문장 (수업 안에서 번호 순서)
create table if not exists public.lesson_lines (
  lesson_id uuid not null references public.lessons(id) on delete cascade,
  seq int not null,
  at_s int not null default 0,                  -- 수업 시작 뒤 몇 초에 한 말인지
  speaker text not null default '',             -- 받아쓰기 서비스가 나눈 말한 사람 번호 (1, 2, ...)
  text text not null,
  created_at timestamptz not null default now(),
  primary key (lesson_id, seq)
);

-- 앱(휴대폰)이 직접 읽지 못하게 잠그고, 서버(비밀 키)만 사용
alter table public.lessons enable row level security;
alter table public.lesson_lines enable row level security;
grant select, insert, update, delete on public.lessons to service_role;
grant select, insert, update, delete on public.lesson_lines to service_role;

-- 확인: 0 이 나오면 성공
select count(*) as lessons from public.lessons;
