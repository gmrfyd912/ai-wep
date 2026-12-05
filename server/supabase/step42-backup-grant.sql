-- 자료 백업이 'game_live' 표를 못 읽던 문제 고침 (2026-12-05)
-- step20 때 서버 키(service_role) 권한 줄이 빠져 있었습니다. 이 줄이 없으면 '웰디의 조선소' 실시간 전투도
-- 표에 저장되지 못하고 서버 메모리에만 있었어요(서버가 다시 켜지면 진행 중 전투가 사라짐).
-- Supabase > SQL Editor 에 통째로 붙여넣고 Run. 여러 번 실행해도 안전합니다.

grant select, insert, update, delete on public.game_live to service_role;

-- 확인: 숫자가 나오면 성공 (0도 성공)
select count(*) as game_live from public.game_live;
