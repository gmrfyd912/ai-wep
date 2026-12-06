-- 안전 점검 체크 (새 기능 7번, 박사 승인 2026-12-06). 관리자가 켜야 보이고 기본은 꺼짐.
-- Supabase > SQL Editor 에 통째로 붙여넣고 Run. 여러 번 실행해도 안전합니다.
-- ⚠ 서버를 배포(main 병합)하기 전에 먼저 실행하세요.

-- 반 명단 (번호·이름). 과정 시작 때 파일·사진·직접 입력. 당번은 번호 순서로 2명씩 한 주. 퇴교(left)는 빼고 이어진다.
create table if not exists public.safety_roster (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  no int not null,
  name text not null,
  user_id uuid references public.users(id) on delete set null,   -- 앱 계정과 이어짐 (이름이 같으면 자동)
  status text not null default 'active' check (status in ('active', 'left')),
  left_on date,
  created_at timestamptz not null default now(),
  unique (course_id, no)
);

-- 당번 순번의 기준: anchor_week(월요일) 주의 당번 첫째가 anchor_no. 그 뒤 주마다 번호 순서로 2명씩.
create table if not exists public.safety_duty (
  course_id uuid primary key references public.courses(id) on delete cascade,
  anchor_week date not null,
  anchor_no int not null,
  updated_by uuid references public.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- 당번 시설 점검: windows(아침 창문 열기) · open(밸브·전원 열기) · close(닫기). 사진은 photos 버킷 safety/ 아래.
create table if not exists public.safety_facility (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  day date not null,
  room text not null,
  kind text not null check (kind in ('windows', 'open', 'close')),
  items jsonb not null default '[]'::jsonb,
  argon boolean not null default false,
  photos jsonb not null default '[]'::jsonb,
  by_user uuid references public.users(id) on delete set null,
  at timestamptz not null default now()
);
create index if not exists safety_facility_course_day on public.safety_facility (course_id, day);

-- 금요일 인수인계: 다음 주 당번이 [인수인계 받았어요]
create table if not exists public.safety_handover (
  course_id uuid not null references public.courses(id) on delete cascade,
  week date not null,
  by_user uuid references public.users(id) on delete set null,
  at timestamptz not null default now(),
  primary key (course_id, week)
);

-- 교육생 보호구 점검: 하루 한 번 (오후엔 다시 안 함). 사진은 저장하지 않고 AI 결과만 ai 에.
create table if not exists public.safety_ppe (
  user_id uuid not null references public.users(id) on delete cascade,
  day date not null,
  course_id uuid references public.courses(id) on delete cascade,
  items jsonb not null default '[]'::jsonb,
  missing jsonb not null default '[]'::jsonb,
  done boolean not null default false,
  ai jsonb,
  quiz boolean,                              -- 오늘 안전 OX 맞혔는지 (안 풀었으면 null)
  room text,
  by text not null default 'self',           -- self(교육생) · teacher(교사가 대신 확인)
  by_user uuid references public.users(id) on delete set null,
  at timestamptz not null default now(),
  primary key (user_id, day)
);
create index if not exists safety_ppe_course_day on public.safety_ppe (course_id, day);

-- "여기 위험해요" 신고
create table if not exists public.safety_reports (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  user_id uuid references public.users(id) on delete cascade,
  kind text not null,
  room text,
  text text,
  text_ko text,
  photo_path text,
  status text not null default 'open' check (status in ('open', 'seen', 'fixed')),
  handled_by uuid references public.users(id) on delete set null,
  handled_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists safety_reports_course on public.safety_reports (course_id, created_at);

-- 같은 알림은 하루 한 번 (open_miss · close_miss · handover)
create table if not exists public.safety_alerts (
  course_id uuid not null references public.courses(id) on delete cascade,
  day date not null,
  kind text not null,
  at timestamptz not null default now(),
  primary key (course_id, day, kind)
);

alter table public.safety_roster enable row level security;
alter table public.safety_duty enable row level security;
alter table public.safety_facility enable row level security;
alter table public.safety_handover enable row level security;
alter table public.safety_ppe enable row level security;
alter table public.safety_reports enable row level security;
alter table public.safety_alerts enable row level security;
grant select, insert, update, delete on public.safety_roster, public.safety_duty, public.safety_facility, public.safety_handover,
  public.safety_ppe, public.safety_reports, public.safety_alerts to service_role;

-- 확인: 표 7개 이름이 나오면 성공
select table_name from information_schema.tables
 where table_schema = 'public' and table_name like 'safety_%' order by table_name;
