// 파워지점 하루 루틴 알림 (Supabase Edge Function: daily-notify)
//  예약(pg_cron) 호출 { kind } + 헤더 x-cron-secret — 시간은 한국 기준, 주말 포함
//   brief      06:40  보험 이슈 브리핑 만들기 (뉴스 RSS → ANTHROPIC_API_KEY 있으면 AI 요약)
//   fc_morning 07:00  FC 아침: 영업방향 + 오늘 TA 목표·할 일 + 브리핑 (전날 22시에 만들어 둔 내용 사용)
//   fc_midday  13:00  중간 점검 (TA 진행)
//   fc_evening 18:00  하루 마무리 — 할 일 체크·내일 할 일 적기
//   fc_remind  20:00  마무리 안 한 사람만 한 번 더
//   sm_lead    22:00  SM: 팀원별 내일 리딩 + 오전 조회 어드바이스 (FC 내일 아침 알림 내용도 이때 만들어 저장)
//  앱 호출 { action: 'preview', member_id? } (로그인 토큰) → 지금 계산하면 나갈 문구 미리보기
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";

const SECRET = (() => { try { const j = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}"); return j.default || Object.values(j)[0] || ""; } catch { return ""; } })()
  || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const sb = createClient(Deno.env.get("SUPABASE_URL")!, SECRET as string, { auth: { persistSession: false } });
const AI_KEY = Deno.env.get("ANTHROPIC_API_KEY") || "";
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-cron-secret", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
const APP = "https://seo9785.github.io/power-fc/";

async function config() {
  const { data, error } = await sb.from("push_config").select("k,v");
  if (error) throw new Error("설정 읽기 실패: " + error.message);
  const c: Record<string, string> = Object.fromEntries((data || []).map((r: any) => [r.k, r.v]));
  if (c.vapid_public && c.vapid_private) webpush.setVapidDetails("mailto:noreply@powerfc.app", c.vapid_public, c.vapid_private);
  return c;
}

// ---- 날짜 (한국 시간)
const kstNow = () => new Date(Date.now() + 9 * 3600e3);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addD = (s: string, n: number) => iso(new Date(new Date(s + "T00:00:00Z").getTime() + n * 864e5));
const man = (n: number) => { const v = Math.round(Number(n || 0) / 1000) / 10; return (v % 1 ? v.toFixed(1) : String(v)) + "만"; };
const DOW = ["일", "월", "화", "수", "목", "금", "토"];
const dlabel = (s: string) => { const d = new Date(s + "T00:00:00Z"); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${DOW[d.getUTCDay()]})`; };

type F = {
  id: string; name: string; grade: string; team_id: string | null; team: string | null; day: string;
  ta_goal: number; ta_done: number; tasks: { t: string; d: boolean }[]; closed: boolean;
  y_ta_goal: number; y_ta_done: number; y_closed: boolean; y_logged: boolean; y_tasks_total: number; y_tasks_done: number;
  month_target: number; month_cnt: number; month_canp: number; month_days_left: number; month_days: number;
  conv_canp: number; conv_to: string; conv_days_left: number; w3_this: number; w3_streak: number; w3_days_left: number;
  unpaid: number; lapse_soon: number; hc_open?: number; hc_fix?: number; hc_deadline?: string | null;
  dow?: number; silson_month?: number; silson_left?: number; lead_due?: number; appt_today?: number;
};
// 마감 시각 (한국) 예: 12/11(금) 18시
const kstLabel = (t?: string | null) => { if (!t) return ""; const d = new Date(new Date(t).getTime() + 9 * 3600e3); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${DOW[d.getUTCDay()]}) ${d.getUTCHours()}시${d.getUTCMinutes() ? d.getUTCMinutes() + "분" : ""}`; };
const CONV = 15500000;

// ---- FC 영업방향: 오늘 집중할 것 (우선순위 순)
function directions(f: F) {
  const out: { k: string; text: string; pri: number }[] = [];
  if ((f.hc_open || 0) > 0) out.push({ k: "hc", pri: 99, text: `해피콜 미완료 ${f.hc_open}건${f.hc_fix ? ` (보완요청 ${f.hc_fix})` : ""} — 마감 ${kstLabel(f.hc_deadline)} 전에 고객께 안내` });
  if (f.lapse_soon > 0) out.push({ k: "lapse", pri: 100, text: `실효예정 ${f.lapse_soon}건 — 오전에 먼저 연락해서 납입 안내` });
  else if (f.unpaid > 0) out.push({ k: "unpaid", pri: 70, text: `미납 ${f.unpaid}건 — 실효 전에 연락` });
  if (f.w3_this < 3) {
    const need = 3 - f.w3_this;
    if (f.w3_streak > 0) out.push({ k: "w3", pri: f.w3_days_left <= 3 ? 95 : 80, text: `3W ${f.w3_streak}주 연속 — 이번 주 ${need}건 더 (일요일까지 ${f.w3_days_left}일)` });
    else out.push({ k: "w3", pri: 50, text: `이번 주 ${need}건 더 하면 3W 시작 (일요일까지 ${f.w3_days_left}일)` });
  }
  if (f.month_target > 0) {
    const gap = f.month_target - f.month_canp;
    if (gap > 0) {
      const pace = f.month_canp / f.month_target, timeUsed = 1 - (f.month_days_left - 1) / f.month_days;
      out.push({ k: "month", pri: pace + 0.1 < timeUsed ? 85 : 60, text: `이달 목표까지 CANP ${man(gap)} (${f.month_days_left}일 남음${pace + 0.1 < timeUsed ? " · 진도 늦음" : ""})` });
    } else out.push({ k: "month", pri: 20, text: `이달 목표 달성! 지금 ${man(f.month_canp)} — 다음 달 미리 준비` });
  }
  if (f.conv_canp < CONV && f.conv_days_left <= 31) {
    const gap = CONV - f.conv_canp;
    if (gap <= 8000000) out.push({ k: "conv", pri: 75, text: `컨벤션까지 CANP ${man(gap)} (${f.conv_days_left}일 남음)` });
  }
  if (f.dow === 6) out.push({ k: "info_sat", pri: 90, text: "토요일 청구 정보전달 — 홈 › 오늘에서 문구 열어 고객들께 보내기" });
  if (f.dow === 1) out.push({ k: "info_mon", pri: 90, text: "월요일 정보전달 — 간병인·치매·종신 빠진 고객과 이번 주 이슈가 준비돼 있어요" });
  if ((f.silson_left || 0) > 0) out.push({ k: "silson", pri: 72, text: `이번 달 실손 5세대 전환 고객 ${f.silson_left}명 — 보장 점검 안내 (계약관리 › 실손 5세대)` });
  if ((f.lead_due || 0) > 0) out.push({ k: "leads", pri: (f.appt_today || 0) > 0 ? 92 : 68, text: `오늘 연락할 가망고객 ${f.lead_due}명${(f.appt_today || 0) > 0 ? ` · 오늘 약속 ${f.appt_today}건` : ""}` });
  if (f.y_logged && f.y_ta_done < f.y_ta_goal) out.push({ k: "ta", pri: 65, text: `어제 TA ${f.y_ta_done}/${f.y_ta_goal}통 — 오늘은 오전에 ${Math.ceil(f.ta_goal / 2)}통 먼저` });
  return out.sort((a, b) => b.pri - a.pri);
}

// ---- SM 리딩 포인트 (FC 한 명)
function leadPoint(f: F) {
  const pts: string[] = [];
  if (!f.y_logged) pts.push("어제 기록 없음 — 아침에 오늘 계획 같이 잡기");
  else {
    if (f.y_ta_done < f.y_ta_goal) pts.push(`TA ${f.y_ta_done}/${f.y_ta_goal} 부족 — 통화 리스트 점검`);
    if (!f.y_closed) pts.push("마무리 체크 안 함");
  }
  if ((f.hc_open || 0) > 0) pts.push(`해피콜 미완료 ${f.hc_open}건 확인`);
  if (f.lapse_soon > 0) pts.push(`실효예정 ${f.lapse_soon}건 연락 확인`);
  if (f.w3_streak > 0 && f.w3_this < 3 && f.w3_days_left <= 3) pts.push(`3W ${f.w3_streak}주 끊길 위험`);
  if (f.month_target > 0 && f.month_canp >= f.month_target) pts.push("이달 목표 달성 — 칭찬");
  else if (f.y_logged && f.y_ta_done >= f.y_ta_goal && f.y_ta_goal > 0) pts.push("TA 목표 채움 — 칭찬");
  return pts.length ? pts : ["특이사항 없음 — 오늘 할 일 확인"];
}

// ---- 오전 조회 어드바이스 (팀)
function morningMeeting(team: F[]) {
  const fcs = team.filter(f => f.grade !== "SM" || team.length === 1);
  const tips: string[] = [];
  const w3risk = fcs.filter(f => f.w3_streak > 0 && f.w3_this < 3);
  const taLow = fcs.filter(f => f.y_logged && f.y_ta_done < f.y_ta_goal);
  const noLog = fcs.filter(f => !f.y_logged);
  const lapse = fcs.reduce((s, f) => s + f.lapse_soon, 0);
  const tgt = fcs.reduce((s, f) => s + Number(f.month_target || 0), 0), canp = fcs.reduce((s, f) => s + Number(f.month_canp || 0), 0);
  const best = [...fcs].sort((a, b) => b.y_ta_done - a.y_ta_done)[0];
  if (tgt > 0) tips.push(`팀 이달 CANP ${man(canp)} / 목표 ${man(tgt)} (${Math.round(canp / tgt * 100)}%) — 남은 ${fcs[0]?.month_days_left ?? 0}일 계획 공유`);
  if (w3risk.length) tips.push(`3W 이어가야 할 사람 ${w3risk.map(f => `${f.name}(${3 - f.w3_this}건)`).join(", ")} — 이번 주 약속 잡기`);
  if (taLow.length >= Math.max(2, Math.ceil(fcs.length / 2))) tips.push(`어제 TA 미달 ${taLow.length}명 — 조회 후 30분 함께 TA 타임`);
  if (noLog.length) tips.push(`어제 기록 안 한 사람 ${noLog.map(f => f.name).join(", ")} — 앱 쓰는 법 한 번 더`);
  const hc = fcs.reduce((s, f) => s + (f.hc_open || 0), 0);
  if (hc) tips.unshift(`해피콜 미완료 ${hc}건 (${fcs.filter(f => f.hc_open).map(f => f.name).join(", ")}) — 오늘 고객 안내 확인`);
  if (lapse) tips.push(`팀 실효예정 ${lapse}건 — 오전 중 연락 완료 목표`);
  if (best && best.y_ta_done > 0) tips.push(`어제 TA 1등 ${best.name} ${best.y_ta_done}통 — 칭찬하고 통화 노하우 1분 공유`);
  return tips.length ? tips.slice(0, 4) : ["팀 상황 무난 — 이번 주 목표와 오늘 할 일 확인"];
}

// ---- 보험 이슈 브리핑
const TOPICS: [string, string][] = [
  ["보험료", "보험료 인상 OR 보험료 인하"],
  ["금리", "기준금리 인상 OR 기준금리 인하 OR 금리 동결"],
  ["신상품", "보험 신상품 출시"],
  ["제도", "보험 세법 개정 OR 보험업법 OR 금융당국 보험"],
  ["건강", "실손보험 OR 건강보험 보장 OR 질병 유행"],
];
const decode = (s: string) => s.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
const FEEDS = ["https://www.yna.co.kr/rss/economy.xml", "https://www.mk.co.kr/rss/30100041/", "https://www.hankyung.com/feed/finance", "https://www.yna.co.kr/rss/health.xml"];
const TOPIC_RE: [string, RegExp][] = [["금리", /금리|기준금리|한은|한국은행/], ["보험료", /보험료/], ["신상품", /신상품|출시/], ["제도", /세법|개정|금융위|금감원|금융당국|보험업법|제도/], ["건강", /실손|건강|질병|암|치매|독감|의료/]];
const parseItems = (x: string) => x.split("<item>").slice(1).map(b => {
  const g = (t: string) => decode((b.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)) || [])[1] || "");
  let title = g("title"); const source = g("source"); const link = g("link"); const pub = g("pubDate");
  if (source && title.endsWith(" - " + source)) title = title.slice(0, -(source.length + 3));
  return { title, source, link, pub };
});
let DIAG: string[] = [];
async function getText(url: string) {
  const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (compatible; PowerFC/1.0)", "Accept": "application/rss+xml, application/xml, text/xml" }, redirect: "follow" });
  const x = await r.text(); DIAG.push(`${new URL(url).hostname}:${r.status}:${x.length}`); return x;
}
async function fetchNews() {
  DIAG = [];
  const items: any[] = []; const seen = new Set<string>();
  const add = (topic: string, it: any) => { const key = it.title.replace(/\s/g, "").slice(0, 18); if (!it.title || seen.has(key)) return false; seen.add(key); items.push({ topic, ...it }); return true; };
  for (const [topic, q] of TOPICS) {   // 1) 구글 뉴스 검색 (주제별 최근 1일)
    try {
      const x = await getText(`https://news.google.com/rss/search?q=${encodeURIComponent(q + " when:1d")}&hl=ko&gl=KR&ceid=KR:ko`);
      let n = 0; for (const it of parseItems(x).slice(0, 6)) { if (add(topic, it) && ++n >= 2) break; }
    } catch (e) { DIAG.push("google:" + String(e).slice(0, 60)); }
  }
  if (items.length < 3) {               // 2) 안 되면 언론사 RSS에서 보험·금리·건강 관련 제목만
    for (const u of FEEDS) {
      try {
        const host = new URL(u).hostname.replace(/^www\./, "");
        for (const it of parseItems(await getText(u)).slice(0, 60)) {
          if (!/보험|금리|실손|연금|세법|금감원|금융위|건강|질병|의료/.test(it.title)) continue;
          const topic = (TOPIC_RE.find(([, re]) => re.test(it.title)) || ["기타"])[0];
          add(topic, { ...it, source: it.source || host });
          if (items.length >= 8) break;
        }
      } catch (e) { DIAG.push(u + ":" + String(e).slice(0, 60)); }
      if (items.length >= 8) break;
    }
  }
  return items;
}
async function aiSummary(items: any[]) {
  if (!AI_KEY || !items.length) return null;
  const list = items.map((x, i) => `${i + 1}. [${x.topic}] ${x.title} (${x.source})`).join("\n");
  const prompt = `보험 설계사(FC)를 위한 아침 브리핑을 만들어 줘. 아래는 오늘 기사 제목 목록이야.\n${list}\n\n` +
    `고객 상담에 쓸 만한 이슈 3개를 골라, 각각 title(15자 이내), point(무슨 일인지 한 문장, 기사 문장을 그대로 옮기지 말고 네 말로), talk(고객과 대화를 시작할 때 꺼낼 소재 한 문장. 특정 상품 권유·수익 보장 표현 금지)를 써. ` +
    `제목만으로 사실이 불확실하면 단정하지 말고 "~라는 보도"처럼 써. JSON만 출력: {"issues":[{"title":"","point":"","talk":""}]}`;
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", headers: { "x-api-key": AI_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: Deno.env.get("ANTHROPIC_MODEL") || "claude-haiku-4-5", max_tokens: 800, messages: [{ role: "user", content: prompt }] }),
    });
    const j = await r.json(); const t = (j.content || []).map((c: any) => c.text || "").join("");
    const m = t.match(/\{[\s\S]*\}/); return m ? JSON.parse(m[0]) : null;
  } catch (_) { return null; }
}
async function makeBrief(day: string, force = false) {
  if (!force) { const { data } = await sb.from("daily_briefs").select("*").eq("day", day).maybeSingle(); if (data && (data.items || []).length) return data; }
  const items = await fetchNews(); const summary = await aiSummary(items);
  const row = { day, items, summary, created_at: new Date().toISOString() };
  if (items.length) await sb.from("daily_briefs").upsert(row);
  return row;
}
const briefLines = (b: any) => b?.summary?.issues?.length ? b.summary.issues.slice(0, 3).map((x: any) => `· ${x.title} — ${x.talk || x.point}`)
  : (b?.items || []).slice(0, 3).map((x: any) => `· [${x.topic}] ${x.title}`);

// ---- 문구
function fcMorning(f: F, brief: any) {
  const dir = directions(f).slice(0, 3);
  const tasks = (f.tasks || []).filter(t => !t.d).slice(0, 3);
  const lines = [
    `오늘 TA 목표 ${f.ta_goal}통`,
    ...(dir.length ? dir.map(d => "▶ " + d.text) : ["▶ 오늘 할 일부터 하나씩"]),
    ...(tasks.length ? [`할 일: ${tasks.map(t => t.t).join(" / ")}`] : []),
    ...(brief ? ["", "오늘의 이슈", ...briefLines(brief)] : []),
  ];
  return { title: `${f.name}님 ${dlabel(f.day)} 오늘의 영업방향`, body: lines.join("\n"), data: { directions: dir, tasks } };
}
function smLead(sm: F, team: F[], day: string) {
  const rows = team.filter(f => f.id !== sm.id || team.length === 1).map(f => ({ id: f.id, name: f.name, points: leadPoint(f), dir: directions(f).slice(0, 2).map(d => d.text) }));
  const tips = morningMeeting(team);
  const body = [`오전 조회: ${tips[0]}`, ...rows.slice(0, 5).map(r => `· ${r.name}: ${r.points[0]}`), rows.length > 5 ? `외 ${rows.length - 5}명은 앱에서` : ""].filter(Boolean).join("\n");
  return { title: `${dlabel(day)} 팀 리딩 요약 (${rows.length}명)`, body, data: { rows, tips } };
}

async function sendTo(memberIds: string[], msgFor: (id: string) => any) {
  if (!memberIds.length) return { ok: 0, gone: 0, fail: 0, subs: 0 };
  const { data: subs } = await sb.from("push_subs").select("id,member_id,endpoint,p256dh,auth,fails").in("member_id", memberIds);
  let ok = 0, gone = 0, fail = 0;
  await Promise.all((subs || []).map(async (s: any) => {
    const m = msgFor(s.member_id); if (!m) return;
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(m), { TTL: 60 * 60 * 6 });
      ok++; await sb.from("push_subs").update({ last_ok: new Date().toISOString(), fails: 0 }).eq("id", s.id);
    } catch (e: any) {
      if (e?.statusCode === 404 || e?.statusCode === 410) { gone++; await sb.from("push_subs").delete().eq("id", s.id); }
      else { fail++; await sb.from("push_subs").update({ fails: (s.fails || 0) + 1 }).eq("id", s.id); }
    }
  }));
  return { ok, gone, fail, subs: (subs || []).length };
}
async function facts(day: string): Promise<F[]> {
  const { data, error } = await sb.rpc("coach_facts_all", { p_today: day });
  if (error) throw new Error(error.message); return (data || []).filter(Boolean);
}
// 22시: 내일 FC 아침 문구를 만들어 저장 + SM 요약
async function prepareTomorrow(day: string) {
  const all = await facts(day); const brief = null;   // 뉴스는 아침에 붙임
  const notes = all.map(f => { const m = fcMorning(f, brief); return { member_id: f.id, day, kind: "fc_morning", title: m.title, body: m.body, data: m.data }; });
  if (notes.length) await sb.from("daily_notes").upsert(notes);
  // 팀원이 아직 없는 SM은 자기 자신을 리딩하는 요약이 되므로 보내지 않음 (베타: SM만 가입한 상태)
  const sms = all.filter(f => f.grade === "SM" && f.team_id && all.some(x => x.team_id === f.team_id && x.id !== f.id));
  const skip = all.filter(f => f.grade === "SM" && !sms.includes(f)).map(f => f.id);
  if (skip.length) await sb.from("daily_notes").delete().eq("day", day).eq("kind", "sm_lead").in("member_id", skip);
  const smNotes = sms.map(sm => { const team = all.filter(f => f.team_id === sm.team_id); const m = smLead(sm, team, day); return { member_id: sm.id, day, kind: "sm_lead", title: m.title, body: m.body, data: m.data }; });
  if (smNotes.length) await sb.from("daily_notes").upsert(smNotes);
  return { all, smNotes };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const body = await req.json().catch(() => ({}));
    const c = await config();
    const today = iso(kstNow());
    if (body.action === "sync_alert") {   // 동기화 PC(az.py 자동): 에즈 로그인 풀림·동기화 실패 → 운영자·총무 폰으로
      const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
      const { data: u } = await sb.auth.getUser(token);
      if (!u?.user) return json({ error: "로그인이 필요해요" }, 401);
      const { data: me } = await sb.from("profiles").select("id,is_owner,can_sync,active").eq("id", u.user.id).maybeSingle();
      if (!(me?.active && (me.is_owner || me.can_sync))) return json({ error: "동기화 권한이 없어요" }, 403);
      const { data: ppl } = await sb.from("profiles").select("id").eq("active", true).or("is_owner.eq.true,can_sync.eq.true");
      const ids = (ppl || []).map((p: any) => p.id);
      const login = body.kind === "login";
      const msg = body.kind === "mz_login"
        ? { title: "메리츠 로그인이 풀렸어요", body: String(body.detail || "전용 PC에서 메리츠 공용 아이디로 다시 로그인해 주세요").slice(0, 160), url: APP, tag: "sync-mz-login" }
        : login
        ? { title: "에즈 로그인이 풀렸어요", body: "동기화 PC에서 '5_에즈로그인' 실행 → 총무님 폰으로 온 인증번호 입력\n그 전까지 앱 계약 동기화가 멈춰요", url: APP, tag: "sync-login" }
        : { title: "에즈 동기화 실패", body: String(body.detail || "동기화 PC의 out\\pf_error.txt 를 확인해 주세요").slice(0, 160), url: APP, tag: "sync-error" };
      const r = await sendTo(ids, () => msg);
      return json({ people: ids.length, ...r });
    }
    if (body.action === "push_notice" || body.action === "push_happycall") {   // 앱: 공지·해피콜 알림 보내기 (권한 확인)
      const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
      const { data: u } = await sb.auth.getUser(token);
      if (!u?.user) return json({ error: "로그인이 필요해요" }, 401);
      const { data: me } = await sb.from("profiles").select("id,grade,is_owner,can_sync,active").eq("id", u.user.id).maybeSingle();
      const isBm = !!(me?.active && (me.is_owner || me.grade === "BM")), canSync = !!(me?.active && (me.is_owner || me.can_sync));
      const { data: ppl } = await sb.from("profiles").select("id,name,grade,team_id,is_owner,can_sync").eq("active", true);
      const P = ppl || [];
      if (body.action === "push_notice") {
        if (!isBm) return json({ error: "운영자·지점장만 보낼 수 있어요" }, 403);
        const { data: n } = await sb.from("notices").select("*").eq("id", body.notice_id).maybeSingle();
        if (!n) return json({ error: "공지를 찾지 못했어요" }, 404);
        const aud = String(n.audience || "all");
        const ids = P.filter((p: any) => aud === "all" || p.is_owner || p.grade === "BM" || (aud === "managers" && (p.grade === "SM" || p.grade === "스태프" || p.can_sync))
          || (aud.startsWith("team:") && p.team_id === aud.slice(5))).map((p: any) => p.id);
        const first = String(n.body || "").split("\n").filter(Boolean).slice(0, 3).map((l: string) => l.replace(/^(NEW|UP|FIX)\s+/, "· ")).join("\n");
        const r = await sendTo(ids, () => ({ title: (n.kind === "patch" ? `업데이트 ${n.version || ""} · ` : "공지 · ") + n.title, body: first || n.title, url: APP + "?notice=" + n.id, tag: "notice-" + n.id }));
        await sb.from("notices").update({ pushed_at: new Date().toISOString() }).eq("id", n.id);
        return json({ people: ids.length, ...r });
      }
      if (!(isBm || canSync)) return json({ error: "총무·운영자·지점장만 보낼 수 있어요" }, 403);
      const { data: hcs } = await sb.from("happycalls").select("member_id,insurer,c_result,i_result,deadline").eq("status", "open").eq("insurer", body.insurer).not("member_id", "is", null);
      const by: Record<string, any[]> = {}; (hcs || []).forEach((h: any) => (by[h.member_id] = by[h.member_id] || []).push(h));
      const fcMsg = (id: string) => { const l = by[id]; if (!l) return null; const fix = l.filter((h: any) => /보완/.test(`${h.c_result}${h.i_result}`)).length; const dl = l.map((h: any) => h.deadline).filter(Boolean).sort()[0];
        return { title: `${body.insurer} 해피콜 미완료 ${l.length}건`, body: `${fix ? `보완요청 ${fix}건 포함 · ` : ""}마감 ${kstLabel(dl)}\n계약관리 › 해피콜에서 확인하고, 안내 끝나면 '완료했어요'를 눌러 주세요`, url: APP + "?tab=work&wv=hc", tag: "hc-" + body.insurer };
      };
      // SM: 우리 팀 미완료 요약
      const team: Record<string, number> = {}; Object.keys(by).forEach(id => { const t = P.find((p: any) => p.id === id)?.team_id; if (t) team[t] = (team[t] || 0) + by[id].length; });
      const smMsg: Record<string, any> = {}; P.filter((p: any) => p.grade === "SM" && team[p.team_id]).forEach((p: any) => { smMsg[p.id] = { title: `우리 팀 ${body.insurer} 해피콜 미완료 ${team[p.team_id]}건`, body: "우리 팀 › 해피콜에서 팀원별로 확인할 수 있어요", url: APP + "?tab=manage&f=hc", tag: "hc-sm-" + body.insurer }; });
      const r1 = await sendTo(Object.keys(by), fcMsg);
      const r2 = await sendTo(Object.keys(smMsg).filter(id => !by[id]), id => smMsg[id]);
      return json({ fc: Object.keys(by).length, sm: Object.keys(smMsg).length, ok: r1.ok + r2.ok, fail: r1.fail + r2.fail });
    }
    if (body.action === "preview") {   // 앱: 로그인한 사람이 볼 수 있는 사람의 문구 미리보기
      const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
      const { data: u } = await sb.auth.getUser(token);
      if (!u?.user) return json({ error: "로그인이 필요해요" }, 401);
      const user = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY") || SECRET, { global: { headers: { Authorization: "Bearer " + token } }, auth: { persistSession: false } });
      const { data: team, error } = await user.rpc("team_coach", { p_day: body.day || today, p_team: null });
      if (error) return json({ error: error.message }, 400);
      const f = (team || []).find((x: any) => x.id === (body.member_id || u.user!.id));
      if (!f) return json({ error: "볼 수 없는 사람이에요" }, 403);
      const { data: b } = await sb.from("daily_briefs").select("*").eq("day", body.day || today).maybeSingle();
      return json({ fc: fcMorning(f, b), sm: f.grade === "SM" ? smLead(f, (team || []).filter((x: any) => x.team_id === f.team_id), body.day || today) : null });
    }
    if (req.headers.get("x-cron-secret") !== c.cron_secret) return json({ error: "forbidden" }, 403);
    if (!c.vapid_public) return json({ error: "푸시 키 없음 (rank-notify 를 한 번 실행해 주세요)" }, 500);
    const kind = body.kind; const dry = !!body.dry;
    if (kind === "event" && body.event === "feedback") {   // 앱 '의견 보내기' → 운영자 폰으로
      const { data: fb } = await sb.from("feedback").select("id,body,screen,member_id").eq("id", body.id).maybeSingle();
      if (!fb) return json({ skip: true });
      const { data: who } = await sb.from("profiles").select("name,grade").eq("id", fb.member_id).maybeSingle();
      const { data: owners } = await sb.from("profiles").select("id").eq("is_owner", true).eq("active", true);
      const ids = (owners || []).map((x: any) => x.id).filter((id: string) => id !== fb.member_id);
      const r = await sendTo(ids, () => ({ title: `의견 · ${who?.name || ""} ${who?.grade || ""}${fb.screen ? ` (${fb.screen})` : ""}`, body: String(fb.body).slice(0, 140), url: APP + "?tab=branch&f=feedback", tag: "fb-" + fb.id }));
      return json({ event: "feedback", ...r });
    }
    if (kind === "brief") { const b = await makeBrief(today, !!body.force); return json({ kind, items: b.items?.length || 0, ai: !!b.summary, diag: DIAG }); }
    if (kind === "fc_morning") {
      const brief = await makeBrief(today).catch(() => null);
      const all = await facts(today);
      const { data: pre } = await sb.from("daily_notes").select("member_id,title,body,data").eq("day", today).eq("kind", "fc_morning");
      const P: Record<string, any> = Object.fromEntries((pre || []).map((r: any) => [r.member_id, r]));
      const msgs: Record<string, any> = {}; const rows: any[] = [];
      for (const f of all) {
        const fresh = fcMorning(f, brief); const base = P[f.id];
        // 22시에 만든 영업방향(SM이 본 것) + 지금 붙이는 오늘의 이슈
        const bodyTxt = base ? [base.body, ...(brief ? ["", "오늘의 이슈", ...briefLines(brief)] : [])].join("\n") : fresh.body;
        msgs[f.id] = { title: base?.title || fresh.title, body: bodyTxt, url: APP + "?tab=home&hv=today", tag: "daily-am-" + today };
        rows.push({ member_id: f.id, day: today, kind: "fc_morning", title: msgs[f.id].title, body: bodyTxt, data: base?.data || fresh.data, sent_at: dry ? null : new Date().toISOString() });
      }
      if (!dry && rows.length) await sb.from("daily_notes").upsert(rows);
      const r = dry ? { dry: true, sample: Object.values(msgs)[0] } : await sendTo(Object.keys(msgs), id => msgs[id]);
      return json({ kind, people: all.length, ...r });
    }
    if (kind === "fc_midday" || kind === "fc_evening" || kind === "fc_remind") {
      const all = await facts(today); const msgs: Record<string, any> = {};
      for (const f of all) {
        const left = (f.tasks || []).filter(t => !t.d).length;
        if (kind === "fc_midday") msgs[f.id] = { title: "점심 점검", body: `TA ${f.ta_done}/${f.ta_goal}통${f.ta_done < f.ta_goal ? ` — 오후에 ${f.ta_goal - f.ta_done}통 남았어요` : " 달성!"}${left ? `\n남은 할 일 ${left}개` : ""}`, url: APP + "?tab=home&hv=today", tag: "daily-mid-" + today };
        if (kind === "fc_evening") msgs[f.id] = { title: "오늘 하루 마무리", body: `TA ${f.ta_done}/${f.ta_goal}통 · 할 일 ${(f.tasks || []).length - left}/${(f.tasks || []).length}\n체크하고 내일 할 일 적어 주세요`, url: APP + "?tab=home&hv=today", tag: "daily-pm-" + today };
        if (kind === "fc_remind" && !f.closed) msgs[f.id] = { title: "마무리 아직이에요", body: "1분이면 돼요 — 오늘 체크하고 내일 할 일 적기", url: APP + "?tab=home&hv=today", tag: "daily-pm-" + today };
      }
      const r = dry ? { dry: true, sample: Object.values(msgs)[0] } : await sendTo(Object.keys(msgs), id => msgs[id]);
      return json({ kind, people: Object.keys(msgs).length, ...r });
    }
    if (kind === "sm_lead") {   // 22시: 내일 날짜로 준비
      const day = addD(today, 1);
      const { smNotes, all } = await prepareTomorrow(day);
      const msgs: Record<string, any> = Object.fromEntries(smNotes.map(n => [n.member_id, { title: n.title, body: n.body, url: APP + "?tab=manage&f=lead", tag: "daily-sm-" + day }]));
      const r = dry ? { dry: true, sample: Object.values(msgs)[0] } : await sendTo(Object.keys(msgs), id => msgs[id]);
      if (!dry) await sb.from("daily_notes").update({ sent_at: new Date().toISOString() }).eq("day", day).eq("kind", "sm_lead");
      return json({ kind, day, people: all.length, sms: smNotes.length, ...r });
    }
    return json({ error: "kind" }, 400);
  } catch (e: any) {
    return json({ error: String(e?.message || e) }, 500);
  }
});
