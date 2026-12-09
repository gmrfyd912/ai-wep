-- 사진 저장 공간 아끼기 (박사 요청 2026-12-09)
-- 사진 원본은 구글 드라이브(AI-WEP-원본사진)에, Supabase에는 화면용 사진만 둡니다.
-- 이 칸에 원본이 드라이브 어디 있는지 적습니다. 예: drive:2026-12/1b2c....jpg
-- 비어 있으면: 막 올라와 대기 폴더(photos/originals/)에 있거나, 아직 옮기지 않은 예전 기록입니다.
-- Supabase > SQL Editor 에 통째로 붙여넣고 Run. 여러 번 실행해도 안전합니다.

alter table public.submissions add column if not exists original_path text;

-- 확인: 숫자가 나오면 성공 (지금은 모두 아직 안 옮긴 사진 수)
select count(*) as not_moved_yet from public.submissions where original_path is null and photo_path is not null;
