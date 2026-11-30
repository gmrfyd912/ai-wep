-- AI W.E.P 평가 E6: 과정 종합 결과 평가표 (교육생별 PDF, AI 최종 의견은 교사가 고쳐 확정) (박사 승인 2026-11-30)
-- Supabase > SQL Editor 에 통째로 붙여넣고 Run. 여러 번 실행해도 안전합니다.
-- (step28-exam-grade.sql 다음에)
-- ⚠ 서버를 배포(main 병합)하기 전에 먼저 실행하세요.

-- 과정 × 교육생 하나에 한 줄: AI 초안, 교사가 고친 최종 의견, 확정 여부
create table if not exists public.final_reports (
  course_id uuid not null references public.courses(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  ai_text text not null default '',            -- AI 가 쓴 초안 (참고용)
  ai_at timestamptz,
  opinion text not null default '',            -- 교사가 고친 최종 의견 (확정해야 PDF 에 들어감)
  confirmed_at timestamptz,
  confirmed_by uuid references public.users(id) on delete set null,
  updated_by uuid references public.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (course_id, user_id)
);
alter table public.final_reports enable row level security;   -- 서버(service key)만 읽고 쓴다
grant select, insert, update, delete on public.final_reports to service_role;   -- 이 줄이 없으면 서버가 표를 못 읽어요

-- 확인: 0 이 나오면 성공
select count(*) as final_reports from public.final_reports;
