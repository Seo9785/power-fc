// 예상 보험금 계산 점검 — node tests/test_claimest.mjs
import assert from 'assert';
await import('../bojang.js'); await import('../claimest.js');
const { CLAIMEST: C, BOJANG: B } = globalThis;
const eq = (a, b, m) => assert.strictEqual(a, b, m);

eq(C.genOf('2008.05.01'), '1세대'); eq(C.genOf('2012-01-01'), '2세대'); eq(C.genOf('2019.03.02'), '3세대'); eq(C.genOf('2026.05.05'), '4세대'); eq(C.genOf('2026-05-06'), '5세대');
eq(C.ruleFor('2세대', '2016.01.01').key, '2세대B'); eq(C.ruleFor('2세대', '2012.01.01').key, '2세대');

// 4세대 의원 외래: 급여 15,000 → 1만 공제, 비급여 50,000 → 3만 공제
let r = C.silson('4세대', [{ kind: 'out', place: 'clinic', date: '2026-11-02', cov: 15000, non: 50000 }]);
eq(r.pay, 25000, '4세대 외래');
// 같은 날 약국은 합쳐서 한 번만 공제
r = C.silson('4세대', [{ kind: 'out', place: 'clinic', date: '2026-11-02', cov: 15000, non: 0 }, { kind: 'rx', place: 'pharmacy', date: '2026-11-02', cov: 6000, non: 0 }]);
eq(r.lines.length, 1); eq(r.pay, 11000, '4세대 외래+약국');
// 3세대 외래: max(1만, 급여10%+비급여20%) / 약국 따로 8천
r = C.silson('3세대', [{ kind: 'out', place: 'clinic', date: '2026-11-02', cov: 15000, non: 50000 }, { kind: 'rx', place: 'pharmacy', date: '2026-11-02', cov: 6000, non: 0 }]);
eq(r.lines[0].pay, 53500); eq(r.lines[1].pay, 0); eq(r.pay, 53500, '3세대');
// 3세대 도수치료 특약: 30%·2만 공제
r = C.silson('3세대', [{ kind: 'out', place: 'clinic', date: '2026-11-02', cov: 0, non: 100000, special: 100000 }]);
eq(r.pay, 70000, '3세대 도수');
// 4세대 입원: 급여 20%, 비급여 30%
r = C.silson('4세대', [{ kind: 'in', place: 'general', date: '2026-11-01', cov: 1000000, non: 2000000 }]);
eq(r.pay, 2200000, '4세대 입원');
// 입원 자기부담 연 200만 상한
r = C.silson('4세대', [{ kind: 'in', place: 'general', date: '2026-11-01', cov: 5000000, non: 6000000 }]);
eq(r.pay, 11000000 - 2000000, '4세대 입원 상한');
// 5세대: 비중증 비급여 50%, 중증 30%
r = C.silson('5세대', [{ kind: 'in', place: 'hospital', date: '2026-11-01', cov: 1000000, non: 1000000 }]);
eq(r.pay, 800000 + 500000, '5세대 비중증 입원');
r = C.silson('5세대', [{ kind: 'in', place: 'hospital', date: '2026-11-01', cov: 1000000, non: 1000000, severe: true }]);
eq(r.pay, 800000 + 700000, '5세대 중증 입원');
// 5세대 외래 급여: 병원 40%
r = C.silson('5세대', [{ kind: 'out', place: 'hospital', date: '2026-11-01', cov: 50000, non: 0 }]);
eq(r.pay, 30000, '5세대 병원 외래');
// 2세대(2009.10~2015.8) 입원 10%
r = C.silson('2세대', [{ kind: 'in', place: 'hospital', cov: 1000000, non: 1000000 }], '2012.01.01');
eq(r.pay, 1800000, '2세대 입원');

// 정액: 암 진단 + 수술 + 입원 4일
const cons = [
  { ins: '삼성생명', kind: 'life', product: '종신', cov: { death: '10000', surg: { a: '20', b: '1000' }, hosp: '2' } },
  { ins: '메리츠화재', kind: 'damage', product: '건강', cov: { cancer: '3000', cancerSurg: { a: '500', b: '2000' }, cancerHosp: { a: '10' }, brain: '1000' } },
  { ins: '현대해상', kind: 'damage', product: '실비', start: '2018.03.02', cov: { silbi: { a: '3세대' } } },
];
let f = C.fixedPays({ codes: ['C50.9'], surgery: true, inDays: 5 }, cons, B);
const by = (l) => f.items.find(i => i.label.startsWith(l));
eq(by('암진단비').min, 30000000); eq(by('암수술비').min, 5000000); eq(by('암입원').min, 500000);
eq(by('일반 수술비').min, 200000); eq(by('일반 수술비').max, 10000000);
eq(by('일반 입원').min, 40000); eq(by('일반 입원').max, 100000);
eq(f.silbi.length, 1); eq(f.silbi[0].gen, '3세대');
assert(!f.items.find(i => i.label.startsWith('뇌혈관')));
// 갑상선암은 유사암
f = C.fixedPays({ codes: ['C73'] }, cons, B); assert(!by('암진단비')); assert(f.items[0].label === '유사암 진단비');
// 뇌경색
f = C.fixedPays({ codes: ['I63.9'] }, cons, B); eq(f.items[0].label, '뇌혈관 진단비'); eq(f.items[0].min, 10000000);
// 고객 안내 문구엔 병명·코드 없음
const txt = C.shareText({ silson: 53500, fixed: [{ label: '암진단비', min: 1, max: 1 }], min: 53501, max: 53501 });
assert(!/C50|유방/.test(txt));
console.log('claimest ok');
