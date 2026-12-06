-- 출석 체크 (새 기능 4번, 박사 승인 2026-12-06)
-- Supabase > SQL Editor 에 통째로 붙여넣고 Run. 여러 번 실행해도 안전합니다.
-- ⚠ 서버를 배포(main 병합)하기 전에 먼저 실행하세요.

-- 교사가 [출석 받기]를 누를 때마다 한 줄 (그 시각이 수업 시작). 번호 4자리는 secret 으로 30초마다 새로 만든다.
create table if not exists public.attendance_sessions (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  day date not null,                         -- 한국 날짜
  started_at timestamptz not null default now(),
  late_min int not null default 10,          -- 이 분이 넘으면 지각
  close_min int not null default 30,         -- 이 분이 넘으면 마감(결석)
  closes_at timestamptz not null,
  ended_at timestamptz,                      -- 교사가 일찍 마감했을 때
  finalized boolean not null default false,  -- 마감 뒤 안 한 사람을 결석으로 적었는지
  secret text not null,
  started_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists attendance_sessions_course_day on public.attendance_sessions (course_id, day);

-- 교육생마다 출석 결과: 출석 present · 지각 late · 결석 absent · 조퇴 early · 공결 excused
create table if not exists public.attendance_marks (
  session_id uuid not null references public.attendance_sessions(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  status text not null check (status in ('present', 'late', 'absent', 'early', 'excused')),
  checked_at timestamptz,
  method text,                               -- code(번호) · voice(웰디) · teacher(교사가 고침) · auto(마감 결석)
  device_id text,                            -- 한 휴대폰 하루 한 사람 확인용
  note text,                                 -- 조퇴·공결 사유
  edited_by uuid references public.users(id) on delete set null,
  edited_at timestamptz,
  primary key (session_id, user_id)
);
create index if not exists attendance_marks_user on public.attendance_marks (user_id);
create index if not exists attendance_marks_device on public.attendance_marks (device_id) where device_id is not null;

alter table public.attendance_sessions enable row level security;
alter table public.attendance_marks enable row level security;
grant select, insert, update, delete on public.attendance_sessions, public.attendance_marks to service_role;

-- 확인: 두 표 이름이 나오면 성공
select table_name from information_schema.tables
 where table_schema = 'public' and table_name in ('attendance_sessions', 'attendance_marks');
