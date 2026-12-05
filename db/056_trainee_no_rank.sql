-- 056: 교육생은 랭킹·실적에서 아예 뺌 (서정원 2026-12-05)
--  운영 DB에 있는 지금 정의를 그대로 가져와 직급 조건에 '교육생'만 더함 (다른 스레드가 고친 내용은 그대로 유지)
--   · app.perf          : 개인·팀·신입 랭킹, 실적표 (p.grade <> '스태프' → not in ('스태프', '교육생'))
--   · app.rank_board    : 주간·월간 랭킹 알림 (not in ('스태프', 'BM') → + '교육생')
--   · app.three_w_board : 3W 랭킹
do $$
declare f text; d text; n text;
begin
  foreach f in array array['app.perf', 'app.rank_board', 'app.three_w_board'] loop
    select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace s on s.oid = p.pronamespace
     where s.nspname || '.' || p.proname = f limit 1;
    if d is null then raise notice '% 없음', f; continue; end if;
    if d like '%교육생%' then continue; end if;   -- 이미 적용됨
    n := replace(replace(d, 'p.grade not in (''스태프'', ''BM'')', 'p.grade not in (''스태프'', ''BM'', ''교육생'')'),
                 'p.grade <> ''스태프''', 'p.grade not in (''스태프'', ''교육생'')');
    if n = d then raise exception '% 에서 직급 조건을 못 찾았어요', f; end if;
    execute n;
  end loop;
end $$;
