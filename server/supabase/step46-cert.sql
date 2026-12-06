-- 선급 용접사 시험 준비 (새 기능 5번, 박사 승인 2026-12-06 "추천대로 만들기")
-- Supabase > SQL Editor 에 통째로 붙여넣고 Run. 여러 번 실행해도 안전합니다.
-- ⚠ 서버를 배포(main 병합)하기 전에 먼저 실행하세요.
-- 시험 종류 표(Appendix 1)는 대외비라 이 파일에 넣지 않습니다. 관리자 화면에서 사진으로 읽거나 직접 넣어요.

-- 시험 종류 (예: SB01 CS-FC-2G/3G). processes·positions 는 앱의 연습 사진과 맞춰 볼 때 쓰는 값
create table if not exists public.cert_tests (
  id uuid primary key default gen_random_uuid(),
  test_no text not null unique,              -- SB01
  code text not null default '',             -- CS-FC-2G/3G
  product text not null default 'plate' check (product in ('plate', 'pipe')),
  joint text not null default 'butt' check (joint in ('butt', 'fillet')),
  auto boolean not null default false,       -- 자동 용접 시험 (AB·AF)
  material text not null default '',         -- CS, SS, 5NS ...
  process text not null default '',          -- 표에 적힌 그대로 (FCAW, GTFC ...)
  processes text[] not null default '{}',    -- 연습 사진의 공정 (FCAW, GTAW ...)
  positions text[] not null default '{}',    -- 시험 자세 (2G, 3G ...)
  filler text not null default '',
  diameter text not null default '',
  thickness text not null default '',
  q_joint text not null default '',          -- 합격하면 할 수 있는 범위 (Qualified Range)
  q_filler text not null default '',
  q_positions text not null default '',
  q_diameter text not null default '',
  q_thickness text not null default '',
  std_minutes int,                           -- 기준 시간 (없으면 설정값)
  active boolean not null default true,
  sort int not null default 0,
  updated_by uuid references public.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

-- 교사가 잡은 시험 (과정·시험 종류·날짜)
create table if not exists public.cert_exams (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  test_id uuid not null references public.cert_tests(id) on delete restrict,
  exam_at timestamptz not null,
  place text not null default '',
  std_minutes int,
  note text not null default '',
  retry_of uuid references public.cert_exams(id) on delete set null,   -- 재시험이면 처음 시험
  mock_started_at timestamptz,               -- 모의 기량평가 시작 (이 뒤에 올린 같은 조건 사진)
  mock_ended_at timestamptz,
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists cert_exams_course on public.cert_exams (course_id, exam_at);

-- 응시자와 결과. positions = {"2G": {"result": "pass|fail", "stage": "visual|ut|bend|macro", "defects": [...]}, ...}
-- mock = {"2G": {"teacher": "pass|fail"}, ...} (모의 기량평가에서 교사가 확정한 것)
create table if not exists public.cert_takers (
  exam_id uuid not null references public.cert_exams(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  result text check (result in ('pass', 'fail', 'absent')),
  positions jsonb not null default '{}'::jsonb,
  mock jsonb not null default '{}'::jsonb,
  note text not null default '',
  entered_by uuid references public.users(id) on delete set null,
  entered_at timestamptz,
  primary key (exam_id, user_id)
);
create index if not exists cert_takers_user on public.cert_takers (user_id);

alter table public.cert_tests enable row level security;
alter table public.cert_exams enable row level security;
alter table public.cert_takers enable row level security;
grant select, insert, update, delete on public.cert_tests, public.cert_exams, public.cert_takers to service_role;

-- 확인: 세 표 이름이 나오면 성공
select table_name from information_schema.tables
 where table_schema = 'public' and table_name in ('cert_tests', 'cert_exams', 'cert_takers');
