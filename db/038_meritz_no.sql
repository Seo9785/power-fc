-- 038 · 메리츠 사번 (2026-12-03)
--  · 가입할 때·내 정보에서 메리츠화재 사번(사용자코드)을 넣을 수 있게 profiles.meritz_no 추가 (선택 입력)
--  · 본인이 고칠 수 있음(guard_profile은 이 칸을 막지 않음), 같은 팀 SM·BM·운영자는 팀원 관리에서 볼 수 있음
alter table public.profiles add column if not exists meritz_no text;
comment on column public.profiles.meritz_no is '메리츠화재 사번(사용자코드), 본인 입력';
