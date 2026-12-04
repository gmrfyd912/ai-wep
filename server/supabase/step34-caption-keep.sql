-- 교육생 휴대폰 자막: 수업 뒤 자막 다시 보기 + "이 부분 모르겠어요" 표시 (박사 승인 2026-12-04)
-- Supabase > SQL Editor 에 통째로 붙여넣고 Run. 여러 번 실행해도 안전합니다.
-- ⚠ 서버를 배포(main 병합)하기 전에 먼저 실행하세요.

-- 수업의 번역 자막 (언어마다 한 줄). 수업 기록이 보관 기간이 지나 지워지면 같이 지워진다.
create table if not exists public.lesson_captions (
  lesson_id uuid not null references public.lessons(id) on delete cascade,
  lang text not null,
  text text not null default '',
  updated_at timestamptz not null default now(),
  primary key (lesson_id, lang)
);

-- 교육생이 자막을 보다가 누른 "이 부분 모르겠어요" 표시
create table if not exists public.lesson_marks (
  id uuid primary key default gen_random_uuid(),
  lesson_id uuid not null references public.lessons(id) on delete cascade,
  user_id uuid references public.users(id) on delete cascade,
  at_s int not null default 0,     -- 수업 시작 뒤 몇 초에 눌렀는지
  pos int not null default 0,      -- 그때까지 받아쓴 한국어 글자 수 (가까운 표시끼리 묶는 데 쓴다)
  ko text not null default '',     -- 그때 선생님이 방금 한 말 (한국어)
  created_at timestamptz not null default now()
);
create index if not exists lesson_marks_lesson on public.lesson_marks (lesson_id, pos);

-- 앱(휴대폰)이 직접 읽지 못하게 잠그고, 서버(비밀 키)만 사용
alter table public.lesson_captions enable row level security;
alter table public.lesson_marks enable row level security;
grant select, insert, update, delete on public.lesson_captions to service_role;
grant select, insert, update, delete on public.lesson_marks to service_role;

-- 확인: 0 이 나오면 성공
select (select count(*) from public.lesson_captions) + (select count(*) from public.lesson_marks) as caption_keep;
