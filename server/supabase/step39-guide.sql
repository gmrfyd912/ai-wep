-- 웰디 사용법 안내: 어떤 안내를 봤는지 사람마다 기억 (박사 승인 2026-12-05)
-- Supabase > SQL Editor 에 통째로 붙여넣고 Run. 여러 번 실행해도 안전합니다.
-- 서버를 배포(main 병합)하기 전이나 후 아무 때나 실행해도 됩니다 (실행 전에는 휴대폰에만 기억).

create table if not exists public.user_guides (
  user_id uuid primary key references public.users(id) on delete cascade,
  seen jsonb not null default '{}'::jsonb,   -- {"student.home": 1, ...} 본 안내 이름 → 판 번호
  off boolean not null default false,        -- "안내 모두 끄기"
  updated_at timestamptz not null default now()
);

-- 앱(휴대폰)이 직접 읽지 못하게 잠그고, 서버(비밀 키)만 사용
alter table public.user_guides enable row level security;
grant select, insert, update, delete on public.user_guides to service_role;

-- 확인: 0 이 나오면 성공
select count(*) as user_guides from public.user_guides;
