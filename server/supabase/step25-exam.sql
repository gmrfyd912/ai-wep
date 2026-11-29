-- AI W.E.P 평가 E2: 이론 시험 출제·검토 (박사 승인 2026-11-29)
-- Supabase > SQL Editor 에 통째로 붙여넣고 Run. 여러 번 실행해도 안전합니다.
-- (step24-assessment.sql 다음에)
-- ⚠ 서버를 배포(main 병합)하기 전에 먼저 실행하세요.
-- 공개 저장소라 실제 시험 문제는 이 파일에 없고, 교사가 앱에서 만든 문제만 Supabase 에 저장됩니다.

-- 시험 (과정마다 용접이론·조선이론·종합이론 등). 틀(문항 수·배점·시간·범위) + 진행 상태
create table if not exists public.exams (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  item_id uuid references public.assessment_items(id) on delete set null,  -- 평가표의 이론 항목 (점수가 들어갈 곳)
  title text not null,
  book_id uuid references public.textbooks(id) on delete set null,
  units jsonb not null default '[]'::jsonb,         -- 출제 범위: [{key,title,start,end}] (PDF 쪽)
  counts jsonb not null default '{}'::jsonb,        -- 유형별 문항 수 {ox,mc,word,short}
  points jsonb not null default '{}'::jsonb,        -- 유형별 배점
  minutes int not null default 60,
  pass_score int not null default 60,
  difficulty jsonb not null default '{}'::jsonb,    -- 난이도 비율(%) {easy,normal,hard}
  bank_percent int not null default 20,             -- 문제 은행에서 가져올 비율(%)
  weak_focus boolean not null default true,         -- 반 오답률이 높은 장에 문항 더 많이
  lesson_note text not null default '',             -- 수업 내용 (교사가 붙여넣기)
  exam_at timestamptz,
  room text not null default '',
  status text not null default 'draft' check (status in ('draft', 'generating', 'review', 'locked')),
  gen_done int not null default 0,
  gen_total int not null default 0,
  gen_error text not null default '',
  forms jsonb not null default '{}'::jsonb,         -- 확정 때 만든 A형·B형 (문항 순서·보기 순서)
  created_by uuid references public.users(id) on delete set null,
  locked_at timestamptz,
  locked_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists exams_course on public.exams (course_id, created_at);

-- 시험 문항 (AI 초안 / 문제 은행 / 교사 직접). 교사가 "확인"한 문항만 시험에 들어감
create table if not exists public.exam_questions (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.exams(id) on delete cascade,
  sort int not null default 0,
  kind text not null check (kind in ('ox', 'mc', 'word', 'short')),
  question text not null,
  choices jsonb not null default '[]'::jsonb,       -- 4지선다 보기 4개
  answer int,                                       -- OX(0=O,1=X)·4지선다(0~3) 정답
  model_answer text not null default '',            -- 단답형 정답 / 서술형 모범 답
  accept jsonb not null default '[]'::jsonb,        -- 단답형 인정 답
  rubric jsonb not null default '[]'::jsonb,        -- 서술형 채점 기준 [{point, score}]
  explanation text not null default '',
  page int,                                         -- 근거 쪽 (PDF 쪽 번호)
  unit_key text not null default '',
  unit_title text not null default '',
  difficulty text not null default 'normal' check (difficulty in ('easy', 'normal', 'hard')),
  source text not null default 'ai' check (source in ('ai', 'bank', 'teacher')),
  bank_id uuid references public.quiz_questions(id) on delete set null,
  flags jsonb not null default '[]'::jsonb,         -- 자체 점검 경고 (two_answers, no_source, leak, long_answer, near_bank)
  checked boolean not null default false,
  checked_by uuid references public.users(id) on delete set null,
  checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists exam_questions_exam on public.exam_questions (exam_id, sort);

-- 확정한 뒤 고친 기록 (누가·언제·무엇을)
create table if not exists public.exam_changes (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.exams(id) on delete cascade,
  question_id uuid references public.exam_questions(id) on delete set null,
  user_id uuid references public.users(id) on delete set null,
  action text not null,                             -- edit / unlock / lock
  before jsonb,
  after jsonb,
  created_at timestamptz not null default now()
);
create index if not exists exam_changes_exam on public.exam_changes (exam_id, created_at desc);

-- 앱(휴대폰)이 직접 읽지 못하게 잠그고, 서버(비밀 키)만 사용. 정답은 서버에만 있음
alter table public.exams enable row level security;
alter table public.exam_questions enable row level security;
alter table public.exam_changes enable row level security;
grant select, insert, update, delete on public.exams, public.exam_questions, public.exam_changes to service_role;

-- 확인: 아래 세 줄이 0 으로 나오면 성공 (표가 만들어졌고 아직 비어 있음)
select (select count(*) from public.exams) as exams,
       (select count(*) from public.exam_questions) as questions,
       (select count(*) from public.exam_changes) as changes;
