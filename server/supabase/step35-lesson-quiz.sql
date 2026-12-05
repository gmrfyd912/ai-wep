-- 수업 요약 복습 문제 (박사 승인 2026-12-05)
-- Supabase > SQL Editor 에 통째로 붙여넣고 Run. 여러 번 실행해도 안전합니다.
-- ⚠ 서버를 배포(main 병합)하기 전에 먼저 실행하세요. (step33-lesson-summary.sql 을 먼저 실행해 두어야 합니다)

-- 수업 요약 하나에 딸린 복습 문제. 요약을 지우면 같이 지워진다.
create table if not exists public.lesson_quiz_questions (
  id uuid primary key default gen_random_uuid(),
  summary_id uuid not null references public.lesson_summaries(id) on delete cascade,
  course_id uuid not null references public.courses(id) on delete cascade,
  seq int not null default 0,
  kind text not null,                             -- ox / mc(객관식) / word(단답형) / short(서술형)
  question text not null,
  choices jsonb not null default '[]'::jsonb,     -- 객관식 보기 4개 / 단답형 다른 정답 / 서술형 채점 핵심 내용
  answer int,                                     -- OX: 0 = O, 1 = X / 객관식: 정답 번호 0~3
  model_answer text not null default '',          -- 단답형 정답 / 서술형 모범 답
  explanation text not null default '',
  from_mark boolean not null default false,       -- 교육생이 "이 부분 모르겠어요"로 표시한 곳에서 낸 문제
  report_count int not null default 0,
  translations jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists lesson_quiz_questions_summary on public.lesson_quiz_questions (summary_id, seq);

-- 교육생 답과 채점 (한 문제에 한 번. 틀린 문제는 다음 날 한 번 더 풀 수 있고 그 결과는 retry_* 에 남는다)
create table if not exists public.lesson_quiz_answers (
  question_id uuid not null references public.lesson_quiz_questions(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  summary_id uuid not null references public.lesson_summaries(id) on delete cascade,
  kind text not null,
  answer text,
  correct boolean,
  score int,                                      -- 0~10 (채점 대기면 비어 있음)
  feedback text not null default '',
  graded_by text not null default 'auto',         -- auto / ai / teacher / pending
  reported boolean not null default false,        -- 이 문제가 이상하다고 알림
  retry_day date,                                 -- 다시 푼 날 (한국 날짜)
  retry_correct boolean,
  created_at timestamptz not null default now(),
  primary key (question_id, user_id)
);
create index if not exists lesson_quiz_answers_user on public.lesson_quiz_answers (user_id, created_at desc);
create index if not exists lesson_quiz_answers_summary on public.lesson_quiz_answers (summary_id);

-- 앱(휴대폰)이 직접 읽지 못하게 잠그고, 서버(비밀 키)만 사용
alter table public.lesson_quiz_questions enable row level security;
alter table public.lesson_quiz_answers enable row level security;
grant select, insert, update, delete on public.lesson_quiz_questions, public.lesson_quiz_answers to service_role;

-- 확인: 0 이 두 번 나오면 성공
select (select count(*) from public.lesson_quiz_questions) as lesson_quiz_questions,
       (select count(*) from public.lesson_quiz_answers) as lesson_quiz_answers;
