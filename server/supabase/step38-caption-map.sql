-- 지난 문장·지난 수업에 "모르겠어요" 표시 (박사 승인 2026-12-05)
-- Supabase > SQL Editor 에 통째로 붙여넣고 Run. 여러 번 실행해도 안전합니다.
-- ⚠ 서버를 배포(main 병합)하기 전에 먼저 실행하세요.

-- 번역 자막의 위치표: 번역 글이 어디까지 왔을 때 한국어 글이 어디까지였는지 [[번역 글자 수, 한국어 글자 수], ...]
-- 교육생이 번역 문장을 누르면 그 문장에 맞는 선생님 말(한국어)을 찾는 데 쓴다. 한국어 글도 이 표에 lang = 'ko' 로 같이 저장된다.
alter table public.lesson_captions add column if not exists map jsonb;

-- 확인: 숫자가 나오면 성공
select count(*) as lesson_captions from public.lesson_captions;
