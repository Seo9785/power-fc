-- 팀 · 보험사 묶음 초기값 (002 다음에 실행)
insert into public.teams(name) values ('2팀'),('3팀'),('4팀'),('5팀'),('6팀'),('7팀'),('8팀'),('9팀') on conflict do nothing;
insert into public.insurer_groups(insurer, group_name, sort_order) values
 ('ABL생명','ABL',1),('흥국생명','흥국',2),('iM라이프','IM라이프',3),('IM라이프','IM라이프',3),('삼성생명','삼성',4),
 ('라이나생명','라이나',5),('KB라이프','KB',6),('KB라이프생명','KB',6),('NH농협생명','농협',7),('농협생명','농협',7),
 ('신한라이프','신한라이프',8),('한화생명','한화',9),('KDB생명','KDB',10),('동양생명','동양생명',11),
 ('미래에셋생명','미래에셋',12),('메트라이프생명','메트라이프',13),('교보생명','교보/하나',14),('하나생명','교보/하나',14)
on conflict (insurer) do nothing;

-- 마지막 안전장치: 비로그인(anon)은 어떤 표에도 접근 못 하게 (나중에 만든 표 포함)
revoke all on all tables in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on functions from anon;
alter default privileges in schema public revoke all on sequences from anon;
