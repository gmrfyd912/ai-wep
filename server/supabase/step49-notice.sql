-- 공지·일정 게시판 (새 기능 8번, 박사 승인 2026-12-06 "추천대로 만들기"). 관리자가 켜야 보이고 기본은 꺼짐.
-- Supabase > SQL Editor 에 통째로 붙여넣고 Run. 여러 번 실행해도 안전합니다.
-- ⚠ 서버를 배포(main 병합)하기 전에 먼저 실행하세요.

-- 공지. scope: all(모두) · students(교육생만) · staff(교사·행정·관리자만) · courses(고른 반: course_ids)
-- tr = 자동 번역 {"en": {"title": "", "body": ""}, ...}. photos = photos 버킷 notice/ 아래 경로들. file = PDF 하나 {path, name}
create table if not exists public.notices (
  id uuid primary key default gen_random_uuid(),
  scope text not null default 'all' check (scope in ('all', 'students', 'staff', 'courses')),
  course_ids jsonb not null default '[]'::jsonb,
  title text not null,
  body text not null default '',
  tr jsonb not null default '{}'::jsonb,
  photos jsonb not null default '[]'::jsonb,
  file jsonb,
  pinned boolean not null default false,
  important boolean not null default false,
  publish_at timestamptz not null default now(),     -- 예약 올리기: 이 시각에 올라가고 알림
  ends_on date,                                      -- 이 날이 지나면 목록에서 내려감 (지난 공지에서 다시 봄)
  published boolean not null default false,          -- 알림·확인할 일을 보냈는지
  remind_sent boolean not null default false,        -- 중요 공지: 다음 날 아침 안 읽은 사람 다시 알림을 보냈는지
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists notices_publish on public.notices (publish_at desc);

-- 누가 봤는지(seen_at), 중요 공지 [확인했어요](ack_at)
create table if not exists public.notice_reads (
  notice_id uuid not null references public.notices(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  seen_at timestamptz,
  ack_at timestamptz,
  primary key (notice_id, user_id)
);
create index if not exists notice_reads_user on public.notice_reads (user_id);

-- 일정. kind: class(수업·실습) · event(행사) · holiday(휴일·휴강) · other(기타). course_ids 가 비면 모두.
-- weekly = 매주 같은 요일 반복 (until 까지). end_day = 여러 날 이어지는 일정(휴강 기간 등)의 마지막 날.
-- 평가·선급 시험·한국 공휴일은 여기 넣지 않고 서버가 자동으로 달력에 보여 준다.
create table if not exists public.schedule_events (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'class' check (kind in ('class', 'event', 'holiday', 'other')),
  title text not null,
  note text not null default '',
  tr jsonb not null default '{}'::jsonb,
  day date not null,
  end_day date,
  start_time text not null default '',
  end_time text not null default '',
  place text not null default '',
  course_ids jsonb not null default '[]'::jsonb,
  weekly boolean not null default false,
  until date,
  notice_id uuid references public.notices(id) on delete set null,
  remind boolean not null default true,
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists schedule_events_day on public.schedule_events (day);

-- 일정 알림을 보냈는지 (하루 전 저녁 eve · 당일 아침 am, 같은 알림 한 번만)
create table if not exists public.schedule_alerts (
  event_id uuid not null references public.schedule_events(id) on delete cascade,
  day date not null,
  kind text not null,
  at timestamptz not null default now(),
  primary key (event_id, day, kind)
);

alter table public.notices enable row level security;
alter table public.notice_reads enable row level security;
alter table public.schedule_events enable row level security;
alter table public.schedule_alerts enable row level security;
grant select, insert, update, delete on public.notices, public.notice_reads, public.schedule_events, public.schedule_alerts to service_role;
