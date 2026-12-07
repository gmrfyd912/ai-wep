-- 회의 듣기 모드 (박사 승인 2026-12-07): 관리자·교사·행정 관리자가 회의를 받아쓰고 보고서로 정리
-- 수업 기록 표(lessons)를 같이 쓴다: kind = 'meeting' 이면 회의 (반 없음, 연 사람만 봄, 지울 때까지 보관)
-- Supabase > SQL Editor 에 통째로 붙여넣고 Run. 여러 번 실행해도 안전합니다.
-- ⚠ 서버를 배포(main 병합)하기 전에 먼저 실행하세요. (먼저 안 하면 수업 듣기도 잠깐 안 돼요)

alter table public.lessons alter column course_id drop not null;
alter table public.lessons add column if not exists kind text not null default 'lesson';
alter table public.lessons add column if not exists title text not null default '';      -- 회의 제목
alter table public.lessons add column if not exists place text not null default '';      -- 장소
alter table public.lessons add column if not exists attendees text not null default '';  -- 참석자 (쉼표로 나눔)
alter table public.lessons add column if not exists report jsonb;                        -- 회의 보고서
alter table public.lessons add column if not exists report_at timestamptz;

do $$ begin
  alter table public.lessons add constraint lessons_kind_check check (kind in ('lesson', 'meeting'));
exception when duplicate_object then null; end $$;

create index if not exists lessons_meeting on public.lessons (teacher_id, started_at desc) where kind = 'meeting';

-- 확인: 0 이 나오면 성공
select count(*) as meetings from public.lessons where kind = 'meeting';
