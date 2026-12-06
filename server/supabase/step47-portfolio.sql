-- 수료 포트폴리오 (새 기능 6번, 박사 승인 2026-12-06 "추천대로 만들기")
-- Supabase > SQL Editor 에 통째로 붙여넣고 Run. 여러 번 실행해도 안전합니다.
-- ⚠ 서버를 배포(main 병합)하기 전에 먼저 실행하세요.

-- 교육생마다(과정마다) 고른 대표 사진, 교사 추천 한마디, 진짜 확인 링크
create table if not exists public.portfolios (
  course_id uuid not null references public.courses(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,   -- 계정이 지워지면 확인 페이지도 함께 사라짐
  picks text[] not null default '{}',          -- 대표 작품 사진(submissions id) 최대 4장. 비어 있으면 자동 추천
  note text not null default '',               -- 교사 추천 한마디 (한국어)
  note_en text not null default '',            -- 영어 PDF 용 (확정할 때 AI 가 옮김, 고칠 수 있음)
  note_by uuid references public.users(id) on delete set null,
  note_confirmed_at timestamptz,               -- 확정해야 PDF 에 들어감
  verify_token text unique,                    -- QR 확인 페이지 주소 (처음 만들 때 정함)
  verify_off boolean not null default false,   -- 교육생이 확인 링크를 끔
  issued_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (course_id, user_id)
);

alter table public.portfolios enable row level security;
grant select, insert, update, delete on public.portfolios to service_role;

-- 확인: portfolios 가 나오면 성공
select table_name from information_schema.tables where table_schema = 'public' and table_name = 'portfolios';
