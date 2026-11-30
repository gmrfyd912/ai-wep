-- 설치용 앱: 휴대폰 알림(푸시) 받는 기기 목록
-- Supabase SQL Editor 에 통째로 붙여넣고 Run. 여러 번 실행해도 괜찮아요.

create table if not exists public.push_tokens (
  token text primary key,                       -- Expo 알림 주소 (ExponentPushToken[...])
  user_id uuid not null references public.users(id) on delete cascade,
  platform text not null default 'android',
  lang text not null default 'ko',              -- 알림 문구 언어 (앱에서 고른 언어)
  updated_at timestamptz not null default now()
);
create index if not exists push_tokens_user on public.push_tokens (user_id);

-- 앱(휴대폰)이 직접 읽지 못하게 잠그고, 서버(비밀 키)만 사용
alter table public.push_tokens enable row level security;
grant select, insert, update, delete on public.push_tokens to service_role;

select count(*) as push_devices from public.push_tokens;
