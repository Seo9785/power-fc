// 급여계산기(seo9785.github.io/salary) '내 급여' 계산을 그대로 옮긴 것.
// 차이점: 계약은 손으로 입력하지 않고 에즈 동기화 계약(모집인=나, 정상·미결)을 씀.
//   월 = 계약일 월, 주차 = 계약일 기준 1~7일 1주 … (급여계산기와 동일), CANP = 에즈 CANP(없으면 환산율표 계산값)
(function (root) {
  const ST = { contracts: [], memberParams: {}, monthlyParams: {}, weeklyTargets: {} };
  const ME = 'me';
  const TAX_RATE = 0.033, WEEK13_PAY_DELAY = 13, DAMAGE_CAMPAIGN_PAY_DELAY = 1;
  const MONTH_CAMPAIGN_THRESHOLD = 100000, MONTH_CAMPAIGN_MULTIPLIER = 4;
  const WEEK_13_THRESHOLD = 100000, WEEK_13_MULTIPLIER = 8, W3_MIN_COUNT = 3, W3_MIN_PREMIUM = 10000;

  function load(policies, saved, expected) {
    const toC = (p, exp) => { const d = p.contract_date || p.receipt_date; const prem = Number(p.premium) || 0;
      return { memberId: ME, month: d.slice(0, 7), week: Math.min(5, Math.ceil(Number(d.slice(8, 10)) / 7)), type: p.kind, premium: prem,
        rate: p.kind === 'life' && prem > 0 ? (Number(p.canp) || 0) / prem * 100 : 100, insurer: p.insurer, product: p.product, date: d, expected: !!exp }; };
    ST.exp = (expected || []).filter(p => p.date && ['life', 'damage'].includes(p.kind)).map(p => toC({ ...p, contract_date: p.date }, true));
    ST.base = (policies || []).filter(p => ['정상', '미결'].includes(p.status) && (p.contract_date || p.receipt_date) && ['life', 'damage'].includes(p.kind)).map(p => {
      const d = p.contract_date || p.receipt_date; const prem = Number(p.premium) || 0;
      return { memberId: ME, month: d.slice(0, 7), week: Math.min(5, Math.ceil(Number(d.slice(8, 10)) / 7)), type: p.kind, premium: prem,
        rate: p.kind === 'life' && prem > 0 ? (Number(p.canp) || 0) / prem * 100 : 100, insurer: p.insurer, product: p.product, date: d };
    });
    ST.contracts = ST.withExp ? ST.base.concat(ST.exp) : ST.base;
    ST.memberParams = (saved && saved.memberParams) || {};
    ST.monthlyParams = (saved && saved.monthlyParams) || {};
    ST.weeklyTargets = (saved && saved.weeklyTargets) || {};
  }
  const k = (m) => `${ME}_${m}`;
  function isCountable(c) { return Number(c.premium) >= 10000; }
  function statsForMonth(memberId, monthStr) {
    const list = ST.contracts.filter(c => c.memberId === memberId && c.month === monthStr && isCountable(c));
    let premium = 0, canp = 0, damage = 0, lifeCount = 0;
    for (const c of list) {
      if (c.type === 'life') { premium += Number(c.premium); canp += Number(c.premium) * (Number(c.rate || 100) / 100); lifeCount += 1; }
      else damage += Number(c.premium);
    }
    return { premium, canp, damage, lifeCount };
  }
  function tieredBonus(amt, threshold, multiplier) {
    if (amt < threshold) return 0;
    const tier = Math.floor(amt / threshold) * threshold;
    return tier * multiplier;
  }
  function computeWeeklyStats(memberId, monthStr) {
    const weeks = [1, 2, 3, 4, 5].map(w => ({ week: w, lifePremium: 0, lifeCanp: 0, lifeCount: 0, damagePremium: 0, damageCount: 0, byInsurer: {}, allCount: 0 }));
    const list = ST.contracts.filter(c => c.memberId === memberId && c.month === monthStr);
    for (const c of list) {
      const w = weeks[(Number(c.week) || 1) - 1]; if (!w) continue;
      if (isCountable(c)) {
        if (c.type === 'life') { w.lifePremium += Number(c.premium); w.lifeCanp += Number(c.premium) * (Number(c.rate || 100) / 100); w.lifeCount += 1; }
        else { w.damagePremium += Number(c.premium); w.damageCount += 1; const ins = c.insurer || '(미입력)'; w.byInsurer[ins] = (w.byInsurer[ins] || 0) + Number(c.premium); }
      }
      if (Number(c.premium) >= W3_MIN_PREMIUM) w.allCount += 1;
    }
    return weeks.map(w => {
      let bonus13 = 0, bonus13Insurer = null;
      for (const [ins, amt] of Object.entries(w.byInsurer)) { const b = tieredBonus(amt, WEEK_13_THRESHOLD, WEEK_13_MULTIPLIER); if (b > 0) { bonus13 += b; bonus13Insurer = ins; } }
      return { ...w, bonus13, bonus13Insurer, is3W: w.allCount >= W3_MIN_COUNT };
    });
  }
  function total13Bonus(memberId, monthStr) { return computeWeeklyStats(memberId, monthStr).reduce((s, w) => s + w.bonus13, 0); }
  function defaultParams() { return { targetLifeCount: 0, targetCanp: 0, targetDamagePremium: 0, extraAdd: 0 }; }
  function getParams(memberId, monthStr) { return Object.assign(defaultParams(), ST.monthlyParams[k(monthStr)] || {}); }
  function defaultMemberInputs() { return { premium: 0, canp: 0, commissionRate: 100, retentionRate: 100, damagePremium: 0, maintenanceCanp: 0, currentBP: 0 }; }
  const hasVal = (v) => v !== undefined && v !== null;
  function shiftMonth(monthStr, delta) { const [y, m] = monthStr.split('-').map(Number); const d = new Date(y, (m - 1) + delta, 1); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); }
  function findCarryRates(memberId, beforeMonthStr) {
    let m = beforeMonthStr;
    for (let i = 0; i < 24; i++) {
      m = shiftMonth(m, -1);
      const saved = ST.memberParams[k(m)];
      if (saved && (hasVal(saved.commissionRate) || hasVal(saved.retentionRate) || hasVal(saved.currentBP) || hasVal(saved.maintenanceCanp))) return Object.assign(defaultMemberInputs(), saved);
    }
    return defaultMemberInputs();
  }
  function getMemberInputs(memberId, monthStr) {
    const saved = ST.memberParams[k(monthStr)] || {};
    const s = statsForMonth(memberId, monthStr);
    const hasOwnRates = hasVal(saved.commissionRate) || hasVal(saved.retentionRate) || hasVal(saved.currentBP) || hasVal(saved.maintenanceCanp);
    const base = (hasOwnRates ? null : findCarryRates(memberId, monthStr)) || defaultMemberInputs();
    const hasPremiumOverride = hasVal(saved.premiumOverride), hasCanpOverride = hasVal(saved.canpOverride), hasDamageOverride = hasVal(saved.damagePremiumOverride);
    return {
      premium: hasPremiumOverride ? saved.premiumOverride : s.premium,
      canp: hasCanpOverride ? saved.canpOverride : s.canp,
      damagePremium: hasDamageOverride ? saved.damagePremiumOverride : s.damage,
      commissionRate: hasVal(saved.commissionRate) ? saved.commissionRate : base.commissionRate,
      retentionRate: hasVal(saved.retentionRate) ? saved.retentionRate : base.retentionRate,
      maintenanceCanp: hasVal(saved.maintenanceCanp) ? saved.maintenanceCanp : base.maintenanceCanp,
      currentBP: hasVal(saved.currentBP) ? saved.currentBP : base.currentBP,
      hasPremiumOverride, hasCanpOverride, hasDamageOverride,
      premiumAuto: s.premium, canpAuto: s.canp, damagePremiumAuto: s.damage,
    };
  }
  function getCampaignOverrides(memberId, monthStr) { return ST.memberParams[k(monthStr)] || {}; }
  function earned13Auto(memberId, monthStr) { return total13Bonus(memberId, monthStr); }
  function earnedDamageCampaignAuto(memberId, monthStr) {
    const list = ST.contracts.filter(c => c.memberId === memberId && c.month === monthStr && c.type === 'damage' && isCountable(c));
    const byInsurer = {};
    for (const c of list) { const ins = c.insurer || '(미입력)'; byInsurer[ins] = (byInsurer[ins] || 0) + Number(c.premium); }
    let bonus = 0; for (const amt of Object.values(byInsurer)) bonus += tieredBonus(amt, MONTH_CAMPAIGN_THRESHOLD, MONTH_CAMPAIGN_MULTIPLIER);
    return bonus;
  }
  function earned13ForMonth(memberId, monthStr) { const ov = getCampaignOverrides(memberId, monthStr).earned13Override; return hasVal(ov) ? ov : earned13Auto(memberId, monthStr); }
  function earnedDamageCampaignForMonth(memberId, monthStr) { const ov = getCampaignOverrides(memberId, monthStr).earnedDamageCampaignOverride; return hasVal(ov) ? ov : earnedDamageCampaignAuto(memberId, monthStr); }

  function computeSalary(memberId, monthStr) {
    const mi = getMemberInputs(memberId, monthStr); const p = getParams(memberId, monthStr);
    const totalPremium = mi.premium, totalCanp = mi.canp, totalDamage = mi.damagePremium;
    const s = statsForMonth(memberId, monthStr); const totalLifeCount = s.lifeCount;
    const remainLifeCount = p.targetLifeCount - totalLifeCount, remainCanp = p.targetCanp - totalCanp, remainDamagePremium = p.targetDamagePremium - totalDamage;
    const productionMonth = shiftMonth(monthStr, -1);
    const payMi = getMemberInputs(memberId, productionMonth);
    const baseCommission = payMi.canp * (payMi.commissionRate / 100) * (payMi.retentionRate / 100) * 0.7;
    const damageCommission = payMi.damagePremium * 6.9;
    const maintenanceFee = payMi.maintenanceCanp * 0.01;
    const paidBP = payMi.currentBP;
    const earned13AutoVal = earned13Auto(memberId, monthStr), earnedDamageCampaignAutoVal = earnedDamageCampaignAuto(memberId, monthStr);
    const earned13ThisMonth = earned13ForMonth(memberId, monthStr), earnedDamageCampaignThisMonth = earnedDamageCampaignForMonth(memberId, monthStr);
    const ov = getCampaignOverrides(memberId, monthStr);
    const has13Override = hasVal(ov.earned13Override), hasDmgOverride = hasVal(ov.earnedDamageCampaignOverride);
    const earnMonthFor13 = shiftMonth(monthStr, -WEEK13_PAY_DELAY), earnMonthForDamageCampaign = shiftMonth(monthStr, -DAMAGE_CAMPAIGN_PAY_DELAY);
    const payable13 = earned13ForMonth(memberId, earnMonthFor13), payableDamageCampaign = earnedDamageCampaignForMonth(memberId, earnMonthForDamageCampaign);
    const grossSalary = baseCommission + damageCommission + payable13 + payableDamageCampaign + paidBP + maintenanceFee + p.extraAdd;
    const taxAmount = grossSalary * TAX_RATE, netSalary = grossSalary - taxAmount;
    const projBaseCommission = p.targetCanp * (mi.commissionRate / 100) * (mi.retentionRate / 100) * 0.7;
    const projDamageCommission = p.targetDamagePremium * 6.9;
    const projMaintenanceFee = mi.maintenanceCanp * 0.01;
    const projPayable13 = earned13ForMonth(memberId, shiftMonth(monthStr, 1 - WEEK13_PAY_DELAY));
    const projPayableDamageCampaign = earnedDamageCampaignForMonth(memberId, shiftMonth(monthStr, 1 - DAMAGE_CAMPAIGN_PAY_DELAY));
    const projGrossSalary = projBaseCommission + projDamageCommission + projPayable13 + projPayableDamageCampaign + mi.currentBP + projMaintenanceFee + p.extraAdd;
    const projTaxAmount = projGrossSalary * TAX_RATE, projNetSalary = projGrossSalary - projTaxAmount;
    // (추가) 지금까지 실적 그대로 다음 달에 받을 급여 — 목표 대신 실제 실적 기준
    const nextActual = computeNext(memberId, monthStr);
    return { totalPremium, totalCanp, totalDamage, totalLifeCount, remainLifeCount, remainCanp, remainDamagePremium,
      baseCommission, damageCommission, maintenanceFee, paidBP, productionMonth, payCommissionRate: payMi.commissionRate, payRetentionRate: payMi.retentionRate,
      earned13ThisMonth, earnedDamageCampaignThisMonth, earned13Auto: earned13AutoVal, earnedDamageCampaignAuto: earnedDamageCampaignAutoVal, has13Override, hasDmgOverride,
      payable13, payableDamageCampaign, earnMonthFor13, earnMonthForDamageCampaign, grossSalary, taxAmount, netSalary,
      projBaseCommission, projDamageCommission, projMaintenanceFee, projPayable13, projPayableDamageCampaign, projGrossSalary, projTaxAmount, projNetSalary,
      nextActual, params: p, memberInputs: mi };
  }
  function computeNext(memberId, monthStr) { // 이번 달 실적이 이대로면 다음 달 급여
    const mi = getMemberInputs(memberId, monthStr); const p = getParams(memberId, shiftMonth(monthStr, 1));
    const g = mi.canp * (mi.commissionRate / 100) * (mi.retentionRate / 100) * 0.7 + mi.damagePremium * 6.9 + mi.maintenanceCanp * 0.01 + mi.currentBP
      + earned13ForMonth(memberId, shiftMonth(monthStr, 1 - WEEK13_PAY_DELAY)) + earnedDamageCampaignForMonth(memberId, monthStr) + (p.extraAdd || 0);
    return { gross: g, net: g * (1 - TAX_RATE) };
  }
  function monthsWithData() {
    const set = new Set(); ST.contracts.forEach(c => set.add(c.month));
    Object.keys(ST.memberParams).forEach(key => set.add(key.slice(ME.length + 1)));
    return [...set].sort();
  }
  function monthRange(a, b) { const out = []; let cur = a, g = 0; while (cur <= b && g < 600) { out.push(cur); cur = shiftMonth(cur, 1); g++; } return out; }
  function campaignHistory(currentMonth) {
    const dataMonths = monthsWithData(); if (!dataMonths.length) return [];
    const months = monthRange(dataMonths[0], shiftMonth(currentMonth, Math.max(WEEK13_PAY_DELAY, DAMAGE_CAMPAIGN_PAY_DELAY)));
    let bal13 = 0, balDmg = 0; const rows = [];
    for (const month of months) {
      const e13 = earned13ForMonth(ME, month), eDmg = earnedDamageCampaignForMonth(ME, month);
      const paid13Now = earned13ForMonth(ME, shiftMonth(month, -WEEK13_PAY_DELAY)), paidDmgNow = earnedDamageCampaignForMonth(ME, shiftMonth(month, -DAMAGE_CAMPAIGN_PAY_DELAY));
      bal13 += e13 - paid13Now; balDmg += eDmg - paidDmgNow;
      if (month > currentMonth) continue;
      if (e13 === 0 && eDmg === 0) continue;
      const pay13Month = shiftMonth(month, WEEK13_PAY_DELAY), payDmgMonth = shiftMonth(month, DAMAGE_CAMPAIGN_PAY_DELAY);
      rows.push({ month, e13, pay13Month, paid13: pay13Month <= currentMonth, eDmg, payDmgMonth, paidDmg: payDmgMonth <= currentMonth, bal13, balDmg });
    }
    return rows;
  }
  function useExpected(on) { ST.withExp = !!on; ST.contracts = on ? (ST.base || []).concat(ST.exp || []) : (ST.base || []); }
  root.SAL = { ST, ME, load, useExpected, statsForMonth, computeWeeklyStats, computeSalary, getMemberInputs, getParams, shiftMonth, monthsWithData, campaignHistory,
    WEEK13_PAY_DELAY, DAMAGE_CAMPAIGN_PAY_DELAY };
})(typeof window !== 'undefined' ? window : globalThis);
