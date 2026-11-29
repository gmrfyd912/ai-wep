-- AI W.E.P 평가 E1: 과정별 평가 항목(가중치) + 실습 평가 (박사 승인 2026-11-29)
-- Supabase > SQL Editor 에 통째로 붙여넣고 Run. 여러 번 실행해도 안전합니다.
-- (step23-game-season.sql 다음에)
-- ⚠ 서버를 배포(main 병합)하기 전에 먼저 실행하세요. 사진 목록이 새 칸(eval_*)을 읽습니다.

-- 평가 항목: 과정마다 "용접이론 10, 필렛 평가 20 ..." 처럼. 받은 점수(100점 만점) × 가중치 ÷ 100 이 평가표에 들어감
create table if not exists public.assessment_items (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  name text not null,
  kind text not null default 'practice' check (kind in ('theory', 'practice')),
  weight numeric not null default 0 check (weight >= 0 and weight <= 100),
  sort int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists assessment_items_course on public.assessment_items (course_id, sort);

-- 실습 평가 회차: 교사가 연다 (조건·기간·올리는 횟수)
create table if not exists public.practice_evals (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.assessment_items(id) on delete cascade,
  course_id uuid not null references public.courses(id) on delete cascade,
  work_type text not null default 'plate',
  process text,                 -- 비면 아무 공정
  position text,                -- 비면 아무 자세
  material text,                -- 비면 아무 재질
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  max_tries int not null default 1 check (max_tries between 1 and 5),
  back_required boolean not null default false,
  note text not null default '',
  created_by uuid references public.users(id) on delete set null,
  closed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists practice_evals_course on public.practice_evals (course_id, starts_at desc);
create index if not exists practice_evals_item on public.practice_evals (item_id);

-- 항목별 점수 (100점 만점). 실습은 교사가 확정한 사진 중 가장 높은 점수, 이론은 교사가 입력
create table if not exists public.assessment_scores (
  item_id uuid not null references public.assessment_items(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  score numeric not null check (score >= 0 and score <= 100),
  source text not null default 'manual' check (source in ('manual', 'practice')),
  submission_id uuid references public.submissions(id) on delete set null,
  note text not null default '',
  updated_by uuid references public.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (item_id, user_id)
);
create index if not exists assessment_scores_user on public.assessment_scores (user_id);

-- 사진 분석 기록에 평가 표시
alter table public.submissions add column if not exists eval_id uuid references public.practice_evals(id) on delete set null;
alter table public.submissions add column if not exists eval_hide_until timestamptz;   -- 평가 기간 끝까지 갤러리·랭킹에서 숨김
alter table public.submissions add column if not exists specimen_no text;              -- 시편 번호
alter table public.submissions add column if not exists eval_status text;              -- pending / confirmed / excluded
alter table public.submissions add column if not exists eval_ai_score numeric;         -- 올릴 때의 AI 예비점수
alter table public.submissions add column if not exists eval_score numeric;            -- 교사가 확정한 점수
alter table public.submissions add column if not exists eval_reasons jsonb not null default '[]'::jsonb;
alter table public.submissions add column if not exists eval_note text not null default '';
alter table public.submissions add column if not exists eval_by uuid references public.users(id) on delete set null;
alter table public.submissions add column if not exists eval_at timestamptz;
create index if not exists submissions_eval on public.submissions (eval_id) where eval_id is not null;

alter table public.assessment_items enable row level security;
alter table public.practice_evals enable row level security;
alter table public.assessment_scores enable row level security;
grant select, insert, update, delete on public.assessment_items, public.practice_evals, public.assessment_scores to service_role;

-- 확인: 아래 세 줄이 0 으로 나오면 성공 (표가 만들어졌고 아직 비어 있음)
select (select count(*) from public.assessment_items) as items,
       (select count(*) from public.practice_evals) as evals,
       (select count(*) from public.assessment_scores) as scores;
