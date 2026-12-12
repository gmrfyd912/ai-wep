-- AI W.E.P 같은 사진은 같은 결과 (사진 지문, 박사 승인 2026-12-12)
-- Supabase > SQL Editor 에 통째로 붙여넣고 Run. 여러 번 실행해도 안전합니다.
-- 같은 사진이 다시 들어오면 비드 인식을 다시 하지 않고 처음 결과를 그대로 씁니다 (server/photo_reuse.py).
-- 사진 자체는 넣지 않고, 사진의 지문(긴 글자)과 처음 분석한 기록 번호만 적습니다.

create table if not exists public.analysis_cache (
  key text primary key,                     -- 사진 지문 + 비드 인식 모델 + 분석 버전 + 분석 조건을 합친 열쇠
  submission_id uuid not null references public.submissions(id) on delete cascade,  -- 처음 분석한 기록 (지우면 이 줄도 사라짐)
  side text not null default 'front',       -- front(정면) · back(이면): 처음 기록의 어느 쪽 결과인지
  photo_hash text not null,                 -- 사진 지문 (화소 전체의 SHA-256)
  vision_model text not null default '',    -- 비드 인식 모델 (예: ai_welding_inspection/4)
  analysis_version text not null default '', -- 분석 엔진 버전 + 분석 설정 지문 (예: 0.5.4+1a2b3c4d)
  vision_calls int not null default 0,      -- 처음 분석 때 비드 인식을 부른 횟수
  hits int not null default 0,              -- 이 결과를 다시 쓴 횟수
  last_hit_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists analysis_cache_photo_idx on public.analysis_cache (photo_hash);
create index if not exists analysis_cache_submission_idx on public.analysis_cache (submission_id);

-- 앱은 이 표에 직접 접근하지 않습니다. 분석 서버(비밀 키)만 읽고 씁니다.
alter table public.analysis_cache enable row level security;
grant select, insert, update, delete on public.analysis_cache to service_role;

-- 확인: 0 이 나오면 성공
select count(*) as analysis_cache from public.analysis_cache;
