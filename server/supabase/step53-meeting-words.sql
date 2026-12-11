-- 회의 받아쓰기 틀린 단어 고치기 + 회의 단어장 (박사 승인 2026-12-11)
-- 받아쓴 글에서 단어를 꾹 눌러 고치면 원래 글을 따로 보관하고, "들린 말 → 맞는 말"을 회의 단어장에 쌓습니다.
-- Supabase > SQL Editor 에 통째로 붙여넣고 Run. 여러 번 실행해도 안전합니다.
-- ⚠ 서버를 배포(main 병합)하기 전에 먼저 실행하세요. (먼저 안 하면 회의 듣기 글자 올리기가 잠깐 안 돼요)

-- 고친 줄의 원래 받아쓴 글 ([원래대로] 되돌리기), 받아쓰기 서비스가 자신 없다고 한 단어 (점선 표시)
alter table public.lesson_lines add column if not exists orig_text text;
alter table public.lesson_lines add column if not exists unsure jsonb not null default '[]'::jsonb;
-- 받아쓴 글을 마지막으로 고친 때 (보고서보다 나중이면 "다시 만들기" 안내)
alter table public.lessons add column if not exists text_edited_at timestamptz;

-- 회의 단어장: 회의 쓰는 사람 모두가 함께 쓰고, 관리자가 관리
create table if not exists public.meeting_words (
  id uuid primary key default gen_random_uuid(),
  heard text not null default '',      -- 들린 말 (잘못 받아쓴 말, 관리자가 맞는 말만 넣으면 빈 글)
  fixed text not null,                 -- 맞는 말
  count int not null default 0,        -- 고친 횟수
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (heard, fixed)
);

alter table public.meeting_words enable row level security;
grant select, insert, update, delete on public.meeting_words to service_role;

-- 확인: 0 이 나오면 성공
select count(*) as meeting_words from public.meeting_words;
