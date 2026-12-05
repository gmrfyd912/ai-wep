-- 홈 맨 위 "확인할 일" (박사 요청 2026-12-05)
-- Supabase > SQL Editor 에 통째로 붙여넣고 Run. 여러 번 실행해도 안전합니다.
-- ⚠ 서버를 배포(main 병합)하기 전에 먼저 실행하세요.

-- 사람마다 확인할 일 한 줄. 같은 일(사람·종류·대상)은 한 줄만 둔다.
create table if not exists public.inbox_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  kind text not null,                           -- lesson_summary / lesson_note / quiz_scored / quiz_pending / quiz_report / signup / tutor_report
  ref_id text not null,                         -- 눌렀을 때 열 대상 (요약·보충 설명·회원 등의 id)
  name text not null default '',                -- 화면에 보여 줄 이름 (수업 주제, 가입한 사람 이름 등)
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  seen_at timestamptz,                          -- 확인한 때 (비어 있으면 홈에 보인다)
  unique (user_id, kind, ref_id)
);
create index if not exists inbox_items_user on public.inbox_items (user_id, created_at desc) where seen_at is null;

-- 앱(휴대폰)이 직접 읽지 못하게 잠그고, 서버(비밀 키)만 사용
alter table public.inbox_items enable row level security;
grant select, insert, update, delete on public.inbox_items to service_role;

-- 확인: 0 이 나오면 성공
select count(*) as inbox_items from public.inbox_items;
