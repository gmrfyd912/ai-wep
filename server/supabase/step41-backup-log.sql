-- 자료 정기 백업 기록 (박사 요청 2026-12-05)
-- 매일 새벽 백업(구글 드라이브)이 끝날 때마다 한 줄씩 남고, 관리자 첫 화면에 마지막 백업 상태가 보입니다.
-- Supabase > SQL Editor 에 통째로 붙여넣고 Run. 여러 번 실행해도 안전합니다.

create table if not exists public.backup_log (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  kind text not null,                 -- backup(매일 백업) / verify(일요일 되살리기 시험)
  ok boolean not null default false,
  tables int not null default 0,      -- 백업한 표 수
  rows bigint not null default 0,     -- 모든 표의 줄 수 합
  new_photos int not null default 0,  -- 그날 새로 백업한 사진 수 (verify: 사진 묶음 수)
  bytes bigint not null default 0,    -- 올린 파일 크기
  drive_free bigint,                  -- 구글 드라이브 남은 공간
  message text not null default ''    -- 실패 이유 (verify 성공이면 시험한 백업 날짜)
);
create index if not exists backup_log_recent on public.backup_log (kind, created_at desc);

-- 앱(휴대폰)이 직접 읽지 못하게 잠그고, 서버(비밀 키)만 사용
alter table public.backup_log enable row level security;
grant select, insert, update, delete on public.backup_log to service_role;

-- 확인: 0 이 나오면 성공
select count(*) as backup_log from public.backup_log;
