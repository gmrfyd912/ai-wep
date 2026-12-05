-- 개인정보처리방침·이용 동의 (2026-12-06)
-- 사용자마다 어느 판에 언제 동의했는지, AI 학습에 사진을 써도 되는지 저장하고, 동의 기록을 남깁니다.
-- Supabase > SQL Editor 에 통째로 붙여넣고 Run. 여러 번 실행해도 안전합니다.

alter table public.users add column if not exists consent_version text;
alter table public.users add column if not exists consented_at timestamptz;
alter table public.users add column if not exists ai_training boolean;

create table if not exists public.consent_log (
  id bigserial primary key,
  user_id uuid not null references public.users(id) on delete cascade,
  version text not null,
  items jsonb not null default '{}'::jsonb,   -- {"age14":true,"terms":true,"privacy":true,"ai_training":false}
  lang text,
  created_at timestamptz not null default now()
);
create index if not exists consent_log_user on public.consent_log (user_id, created_at desc);
alter table public.consent_log enable row level security;

grant select, insert, update, delete on public.consent_log to service_role;
grant usage, select on sequence public.consent_log_id_seq to service_role;

-- 확인: 숫자가 나오면 성공 (0도 성공)
select count(*) as consent_log, (select count(*) from public.users where consent_version is not null) as agreed
from public.consent_log;
