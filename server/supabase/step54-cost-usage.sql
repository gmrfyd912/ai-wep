-- AI W.E.P 관리자 비용 사용 화면: 쓴 만큼 적어 두는 표 (박사 승인 2026-12-11)
-- Supabase > SQL Editor 에 통째로 붙여넣고 Run. 여러 번 실행해도 안전합니다.
-- 숫자만 적습니다 (대화 내용·사진은 넣지 않아요).

-- 하루치: 날짜·항목·모델·기능·사람·과정마다 한 줄
create table if not exists public.usage_daily (
  id uuid primary key default gen_random_uuid(),
  day date not null,                 -- 한국 시간 날짜
  kind text not null,                -- ai(AI 글쓰기) · stt(받아쓰기) · vision(비드 인식)
  model text not null default '',    -- claude-haiku-5-5 · soniox-rt · roboflow …
  feature text not null default '',  -- 어느 기능 (tutor·report·lesson·meeting …)
  user_id text not null default '',  -- 쓴 사람 (모르면 빈 값)
  course_id text not null default '',
  calls bigint not null default 0,   -- 횟수
  in_tok bigint not null default 0,  -- AI 가 읽은 토큰
  out_tok bigint not null default 0, -- AI 가 쓴 토큰
  units double precision not null default 0  -- 받아쓴 초
);
create unique index if not exists usage_daily_key
  on public.usage_daily (day, kind, model, feature, user_id, course_id);

-- 한 달치: 월·항목·모델·기능마다 한 줄 (월별·연별 화면을 빨리 보여 주려고)
create table if not exists public.usage_monthly (
  id uuid primary key default gen_random_uuid(),
  month text not null,               -- 2026-12
  kind text not null,
  model text not null default '',
  feature text not null default '',
  calls bigint not null default 0,
  in_tok bigint not null default 0,
  out_tok bigint not null default 0,
  units double precision not null default 0
);
create unique index if not exists usage_monthly_key
  on public.usage_monthly (month, kind, model, feature);

alter table public.usage_daily enable row level security;
alter table public.usage_monthly enable row level security;
grant select, insert, update, delete on public.usage_daily, public.usage_monthly to service_role;

-- 무료 범위 남은 양: 자료(DB)와 파일 저장 공간을 얼마나 썼는지 (서버만 부를 수 있음)
create or replace function public.usage_storage() returns jsonb
language sql security definer set search_path = public, storage as $$
  select jsonb_build_object(
    'db_bytes', pg_database_size(current_database()),
    'storage_bytes', coalesce((select sum((metadata->>'size')::bigint) from storage.objects), 0));
$$;
revoke all on function public.usage_storage() from public;
revoke all on function public.usage_storage() from anon, authenticated;
grant execute on function public.usage_storage() to service_role;

-- 확인: 0 이 나오면 성공
select count(*) as usage_daily from public.usage_daily;
