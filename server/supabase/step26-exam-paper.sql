-- AI W.E.P 평가 E3: 종이 시험 (문제지·답안지·정답지 내려받기 + 종이 답 입력·자동 채점) (박사 승인 2026-11-29)
-- Supabase > SQL Editor 에 통째로 붙여넣고 Run. 여러 번 실행해도 안전합니다.
-- (step25-exam.sql 다음에)
-- ⚠ 서버를 배포(main 병합)하기 전에 먼저 실행하세요.

-- 교육생별 시험 결과 (종이 시험은 교사가 답을 입력, 앱 응시는 다음 단계)
create table if not exists public.exam_results (
  exam_id uuid not null references public.exams(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  mode text not null default 'paper' check (mode in ('paper', 'app')),
  form text not null default 'A' check (form in ('A', 'B')),
  absent boolean not null default false,             -- 결시
  answers jsonb not null default '{}'::jsonb,        -- {문항 id: 답} (보기 번호는 A형 기준으로 바꿔 저장)
  marks jsonb not null default '{}'::jsonb,          -- {문항 id: 받은 점수}
  raw_score numeric not null default 0,              -- 받은 점수 합
  max_score numeric not null default 0,              -- 만점 (배점 합)
  score numeric,                                     -- 100점 만점으로 바꾼 점수 (평가표에 들어감)
  note text not null default '',
  graded_by uuid references public.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (exam_id, user_id)
);
create index if not exists exam_results_user on public.exam_results (user_id);

-- 평가표 점수에 '시험'에서 온 점수 표시를 더함
alter table public.assessment_scores drop constraint if exists assessment_scores_source_check;
alter table public.assessment_scores add constraint assessment_scores_source_check
  check (source in ('manual', 'practice', 'exam'));

alter table public.exam_results enable row level security;
grant select, insert, update, delete on public.exam_results to service_role;

-- 확인: 0 이 나오면 성공 (표가 만들어졌고 아직 비어 있음)
select count(*) as exam_results from public.exam_results;
