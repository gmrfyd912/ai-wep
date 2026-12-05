-- 계정별 앱 언어 기억 (점검 방2, 박사 승인 2026-12-05)
-- 교실 공용 태블릿·PC에서도 로그인하면 그 사람 언어로 바뀝니다.
-- Supabase > SQL Editor 에 통째로 붙여넣고 Run. 여러 번 실행해도 안전합니다.
-- 실행 전에도 앱은 그대로 쓸 수 있습니다 (언어는 기기에만 기억).

alter table public.users add column if not exists lang text;

-- 확인: lang 칸이 보이면 성공
select column_name from information_schema.columns where table_schema = 'public' and table_name = 'users' and column_name = 'lang';
