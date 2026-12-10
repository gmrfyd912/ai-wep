-- 과정별 교재 고르기 (박사 요청 2026-12-10)
-- 과정마다 쓸 교재를 여러 권 고를 수 있습니다. 고르지 않은 과정은 ★ 기본 교재를 그대로 씁니다.
-- Supabase > SQL Editor 에 통째로 붙여넣고 Run. 여러 번 실행해도 안전합니다.

create table if not exists public.course_textbooks (
  course_id uuid not null references public.courses(id) on delete cascade,
  book_id uuid not null references public.textbooks(id) on delete cascade,
  sort int not null default 0,
  created_at timestamptz not null default now(),
  primary key (course_id, book_id)
);
create index if not exists course_textbooks_book on public.course_textbooks (book_id);

-- 앱(휴대폰)이 직접 읽지 못하게 잠그고, 서버(비밀 키)만 사용
alter table public.course_textbooks enable row level security;
grant select, insert, update, delete on public.course_textbooks to service_role;

-- 확인: 0 이 나오면 성공 (아직 아무 과정도 교재를 고르지 않음)
select count(*) as course_textbooks from public.course_textbooks;
