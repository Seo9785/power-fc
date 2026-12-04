-- 052 · 보장 진단 권장 기준을 FC마다 따로 (2026-12-04)
--  · 보장분석 '보장 진단' 탭의 권장 금액(암진단비 1억 등)은 지금까지 지점 기본값 하나였음 → FC가 자기 기준으로 바꿀 수 있게
--  · 고객 정보가 아니라 FC의 상담 기준(만원 숫자 몇 개)이라 내 프로필에 둠. 비어 있으면 지점 기본값(bojang.js BENCH)
--  · 모양 예: {"death":{"a":5000},"surg":{"b":1000},"cancer":{"a":10000},"cancerSurg":{"a":1000,"b":5000},"silbi":"have","driver":false}
--  · 본인 프로필 고치기 권한(기존 정책) 그대로 씀. 앱은 이 칸이 없을 때(적용 전)는 폰에만 저장
alter table public.profiles add column if not exists bojang_bench jsonb;
alter table public.profiles drop constraint if exists profiles_bojang_bench_size;
alter table public.profiles add constraint profiles_bojang_bench_size check (bojang_bench is null or (jsonb_typeof(bojang_bench) = 'object' and length(bojang_bench::text) <= 2000));
comment on column public.profiles.bojang_bench is '보장 진단 권장 기준(만원). null = 지점 기본값';
