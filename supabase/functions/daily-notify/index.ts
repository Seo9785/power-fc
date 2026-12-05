// 파워지점 하루 루틴 알림 (Supabase Edge Function: daily-notify)
//  예약(pg_cron) 호출 { kind } + 헤더 x-cron-secret — 시간은 한국 기준, 주말 포함
//   brief      06:40  보험 이슈 브리핑 만들기 (뉴스 RSS → ANTHROPIC_API_KEY 있으면 AI 요약)
//   fc_morning 07:00  FC 아침: 영업방향 + 오늘 TA 목표·할 일 + 브리핑 (전날 22시에 만들어 둔 내용 사용)
//   fc_midday  13:00  중간 점검 (TA 진행)
//   fc_evening 18:00  하루 마무리 — 할 일 체크·내일 할 일 적기
//   fc_remind  20:00  마무리 안 한 사람만 한 번 더
//   sm_lead    22:00  SM: 팀원별 내일 리딩 + 오전 조회 어드바이스 (FC 내일 아침 알림 내용도 이때 만들어 저장)
//  앱 호출 { action: 'preview', member_id? } (로그인 토큰) → 지금 계산하면 나갈 문구 미리보기
//  동기화 PC { action: 'incentive_parse', doc_id } → 에즈 시책표 원본을 Claude로 읽어 시책 자동 등록 (ANTHROPIC_API_KEY 필요)
//  동기화 PC { action: 'incentive_notify', files, items, titles } → 운영자·총무·지점장 폰 알림
//  앱 { action: 'info_suggest', keyword?, issue?, topic? } (로그인 토큰) → 정보전달 헤드라인·관심 멘트·보낼 문구 3안 (ANTHROPIC_API_KEY 필요)
//  앱 { action: 'counsel_read', file:{mime,data} } (로그인 토큰) → 상담자료 주제·제목·요약·키워드 + 고객 개인정보 보이는지. 파일 저장 안 함
//  앱 { action: 'claim_read', files:[{mime,data}] } (로그인 토큰) → 병원서류(영수증·진단서 등)에서 진료비·질병코드만 읽어 돌려줌. 서류·결과 저장 안 함 (ANTHROPIC_API_KEY 필요)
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
// ---- 월요일 정보전달: 이슈·키워드 → 마케팅 헤드라인 + 관심 멘트 + 보낼 문구 3안 (심의는 보내는 사람이 판단)
const INFO_MODEL = Deno.env.get("INFO_MODEL") || "claude-sonnet-5-5";
const INFO_SCHEMA = { type: "object", additionalProperties: false, required: ["ideas"], properties: { ideas: { type: "array", items: {
  type: "object", additionalProperties: false, required: ["headline", "hook", "message"],
  properties: { headline: { type: "string" }, hook: { type: "string" }, message: { type: "string" } } } } } };
async function infoSuggest(body: any) {
  if (!AI_KEY) return { error: "AI 키가 아직 연결되지 않았어요 (ANTHROPIC_API_KEY)" };
  const kw = String(body.keyword || "").trim().slice(0, 80);
  const is = body.issue && body.issue.title ? body.issue : null;
  if (!kw && !is) return { error: "이슈를 고르거나 키워드를 적어 주세요" };
  const m = kstNow().getUTCMonth() + 1;
  const prompt = `너는 한국 보험 설계사(FC)의 카카오톡 마케팅 카피라이터야. FC가 기존 고객·가망고객에게 매주 월요일 보내는 정보전달 메시지를 만들어.\n` +
    (is ? `이번 주 이슈: ${is.title}${is.point ? `\n내용: ${is.point}` : ""}${is.source ? ` (${is.source})` : ""}\n` : "") +
    (kw ? `FC가 고른 키워드: ${kw}\n` : "") + `지금은 ${m}월이야.\n\n` +
    `서로 다른 각도로 3안을 써. 각 안은:\n` +
    `- headline: 카톡 첫 줄에 올릴 시선 끄는 헤드라인 (25자 이내, ※나 #해시태그 써도 됨)\n` +
    `- hook: 고객이 "나도 해당되나?" 하고 답장하고 싶어지는 한두 문장 멘트\n` +
    `- message: 바로 보낼 전체 문구. 첫 줄은 headline, 빈 줄 다음 "안녕하세요 {서명}입니다."로 시작하고, 이슈 설명 → 고객에게 왜 중요한지 → 무료 점검·상담 제안 순서로 8~14줄. 마지막은 부담 없이 연락 달라는 말.\n` +
    `친근하고 짧은 문장, 줄바꿈 많이. 이모지 쓰지 마. 이슈에 없는 숫자·날짜·제도 내용을 지어내지 마 (모르면 일반적인 표현으로). {서명}은 그대로 둬.`;
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST", headers: { "x-api-key": AI_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: INFO_MODEL, max_tokens: 3000, output_config: { format: { type: "json_schema", schema: INFO_SCHEMA } }, messages: [{ role: "user", content: prompt }] }),
  });
  const j = await r.json();
  if (!r.ok) return { error: `AI ${r.status}: ${j?.error?.message || ""}`.slice(0, 200) };
  const t = (j.content || []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("");
  try { const o = JSON.parse(t); return { ideas: (o.ideas || []).slice(0, 3) }; } catch (_) { return { error: "추천을 읽지 못했어요. 다시 눌러 주세요" }; }
}
// ── 병원서류 AI 읽기 (예상 보험금) — 받은 서류는 이 호출 안에서만 쓰고 저장·기록하지 않음. 결과에 이름·주민번호 같은 신원 정보는 넣지 않게 함
const CLAIM_MODEL = Deno.env.get("CLAIM_MODEL") || "claude-sonnet-5-5";
const CLAIM_DOC = { type: "object", additionalProperties: false,
  required: ["type", "hospital", "place", "kind", "date", "in_days", "cov", "non", "special", "codes", "surgery", "surgery_names", "targeted", "severe", "note"],
  properties: {
    type: { type: "string", enum: ["bill", "rx", "detail", "dx", "surg", "stay", "script", "visit", "etc"] },
    hospital: { type: "string" }, place: { type: "string", enum: ["clinic", "hospital", "general", "tertiary", "pharmacy", ""] },
    kind: { type: "string", enum: ["out", "in", "rx", ""] }, date: { type: "string" }, in_days: { type: "integer" },
    cov: { type: "integer" }, non: { type: "integer" }, special: { type: "integer" },
    codes: { type: "array", items: { type: "string" } }, surgery: { type: "boolean" }, surgery_names: { type: "array", items: { type: "string" } },
    targeted: { type: "boolean" }, severe: { type: "boolean" }, note: { type: "string" } } };
const CLAIM_SCHEMA = { type: "object", additionalProperties: false, required: ["docs"], properties: { docs: { type: "array", items: CLAIM_DOC } } };
const CLAIM_PROMPT = `한국 병원·약국 서류 사진(또는 PDF)이야. 보험설계사가 실손·정액 보험금 예상액을 계산하려고 해. 서류마다 docs 하나씩 만들어 (한 장에 서류가 여러 개면 나눠).
- type: bill 진료비 계산서·영수증 / rx 약제비 계산서·영수증 / detail 진료비 세부내역서 / dx 진단서·소견서 / surg 수술확인서 / stay 입퇴원확인서 / script 처방전 / visit 진료·통원확인서 / etc 그 밖
- hospital: 병원·약국 이름. place: 요양기관 종류(영수증 체크칸, 없으면 이름으로: ○○의원 clinic, ○○병원 hospital, 종합병원·대학병원·의료원 general, 상급종합병원 tertiary, 약국 pharmacy). 모르면 ""
- kind: 외래 out / 입원 in / 약국 rx. date: 진료일(입원이면 입원일) YYYY-MM-DD, 모르면 "". in_days: 입원 일수(입원일~퇴원일 포함), 아니면 0
- 금액은 원 단위 정수, 영수증 '합계' 줄 기준. cov = 급여 '일부본인부담 본인부담금' + '전액본인부담' (상한액 초과금은 빼). non = 비급여 합계(선택진료료 포함). 공단부담금은 넣지 마. 영수증이 아니면 0
- special: 세부내역서에 보이는 도수치료·체외충격파·증식치료·비급여 주사·MRI 금액 합(비급여), 안 보이면 0
- codes: 질병분류기호(KCD, 예 K35.8, C50.9, S82.2). 산정특례 V코드(V193 등)는 넣지 말고 severe=true로. 안 보이면 []
- surgery: 수술을 받았다고 나오면 true(수술료·수술명·수술확인서). surgery_names: 수술명. targeted: 표적항암 치료가 보이면 true
- severe: 산정특례(V코드)나 중증 등록이 보이면 true
- note: 읽기 어려운 부분·확인할 점을 짧게. 없으면 ""
환자 이름·주민번호·주소·전화번호·등록번호 같은 신원 정보는 어떤 칸에도 쓰지 마. 안 보이는 숫자는 지어내지 말고 0.`;
async function claimRead(files: any[]): Promise<any> {
  if (!AI_KEY) return { error: "AI 키가 아직 연결되지 않았어요 (ANTHROPIC_API_KEY)" };
  const ok = (files || []).filter((f: any) => f && typeof f.data === "string" && /^(image\/(jpeg|png|webp)|application\/pdf)$/.test(f.mime)).slice(0, 8);
  if (!ok.length) return { error: "서류 사진(JPG·PNG) 또는 PDF를 올려 주세요" };
  if (ok.reduce((t: number, f: any) => t + f.data.length, 0) > 14_000_000) return { error: "서류가 너무 커요. 한 번에 몇 장씩 나눠 올려 주세요" };
  const content: any[] = ok.map((f: any) => f.mime === "application/pdf"
    ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: f.data } }
    : { type: "image", source: { type: "base64", media_type: f.mime, data: f.data } });
  content.push({ type: "text", text: CLAIM_PROMPT });
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST", headers: { "x-api-key": AI_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: CLAIM_MODEL, max_tokens: 4000, output_config: { format: { type: "json_schema", schema: CLAIM_SCHEMA } }, messages: [{ role: "user", content }] }),
  });
  const j = await r.json();
  if (!r.ok) return { error: `AI ${r.status}: ${j?.error?.message || ""}`.slice(0, 200) };
  if (j.stop_reason === "refusal") return { error: "AI가 이 서류를 읽지 않았어요. 직접 입력해 주세요" };
  const t = (j.content || []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("");
  try { const o = JSON.parse(t); return { docs: (o.docs || []).slice(0, 20), files: ok.length }; } catch (_) { return { error: "읽은 내용을 정리하지 못했어요. 다시 눌러 주세요" }; }
}
// ── 공용 상담자료실 (057): 올리기 전에 AI가 주제·제목·요약을 붙이고 고객 개인정보가 보이는지 봄. 파일은 여기서 저장하지 않음
const COUNSEL_TOPICS = ["암", "뇌·심장", "실손·의료비", "간병·치매", "연금·노후", "종신·사망", "저축·목돈", "어린이·태아", "운전자·자동차", "상속·세금", "상담 화법", "보험 상식", "기타"];
const COUNSEL_SCHEMA = { type: "object", additionalProperties: false, required: ["topic", "title", "summary", "tags", "pii", "pii_note"],
  properties: { topic: { type: "string", enum: COUNSEL_TOPICS }, title: { type: "string" }, summary: { type: "string" },
    tags: { type: "array", items: { type: "string" } }, pii: { type: "boolean" }, pii_note: { type: "string" } } };
const COUNSEL_PROMPT = `보험 설계사들이 고객 상담·카톡 안내에 같이 쓰려고 올린 자료(이미지 또는 PDF)야.
- topic: 가장 맞는 주제 하나 (${COUNSEL_TOPICS.join(", ")})
- title: 자료실 목록에 보일 제목 25자 이내 (예: "암 치료비 평균 비용 한 장 정리")
- summary: 무엇을 보여 주는 자료인지, 어떤 고객 상담에 쓰면 좋은지 1~2문장
- tags: 찾기 쉬운 키워드 3~6개 (예: 표적항암, 비급여, 5세대 실손)
- pii: 실제 고객 한 사람을 알아볼 수 있는 정보가 보이면 true. 예: 고객 이름과 전화번호·생년월일·주소가 같이 보임, 주민번호, 증권번호·계좌번호, 실제 고객의 보장분석·청약서·진단서 화면. 상품 안내문의 예시 인물("홍길동", "40세 남자")·설계사 본인 명함·회사 대표번호는 false
- pii_note: pii가 true면 어떤 정보가 보이는지 짧게 (값은 쓰지 마), 아니면 ""
자료 내용에 있는 숫자·이름을 title·summary·tags에 옮겨 적지 마(개인정보가 아니어도 숫자 대신 내용만).`;
async function counselRead(f: any): Promise<any> {
  if (!AI_KEY) return { error: "AI 키가 아직 연결되지 않았어요 (ANTHROPIC_API_KEY)" };
  if (!f || typeof f.data !== "string" || !/^(image\/(jpeg|png|webp)|application\/pdf)$/.test(f.mime)) return { error: "이미지(JPG·PNG) 또는 PDF만 올릴 수 있어요" };
  if (f.data.length > 14_000_000) return { error: "파일이 너무 커요 (10MB까지)" };
  const doc = f.mime === "application/pdf" ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: f.data } }
    : { type: "image", source: { type: "base64", media_type: f.mime, data: f.data } };
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST", headers: { "x-api-key": AI_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: Deno.env.get("COUNSEL_MODEL") || "claude-sonnet-5-5", max_tokens: 1200, output_config: { format: { type: "json_schema", schema: COUNSEL_SCHEMA } },
      messages: [{ role: "user", content: [doc, { type: "text", text: COUNSEL_PROMPT }] }] }),
  });
  const j = await r.json();
  if (!r.ok) return { error: `AI ${r.status}: ${j?.error?.message || ""}`.slice(0, 200) };
  if (j.stop_reason === "refusal") return { error: "AI가 이 자료를 읽지 않았어요" };
  const t = (j.content || []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("");
  try { const o = JSON.parse(t); return { topic: o.topic, title: String(o.title || "").slice(0, 80), summary: String(o.summary || "").slice(0, 400), tags: (o.tags || []).slice(0, 6).map((x: any) => String(x).slice(0, 20)), pii: !!o.pii, pii_note: String(o.pii_note || "").slice(0, 120) }; }
  catch (_) { return { error: "읽은 내용을 정리하지 못했어요. 다시 해 주세요" }; }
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
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(m), { TTL: m.ttl || 60 * 60 * 6 });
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

// ---- 에즈 시책표(시상안) 자동 등록 — 동기화 PC(pc/ez_sichaek.py)가 올린 원본을 Claude로 읽어 incentives 에 넣음
const INC_MODEL = Deno.env.get("INCENTIVE_MODEL") || "claude-opus-5-5";
const b64 = (buf: ArrayBuffer) => { const u = new Uint8Array(buf); let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const INC_SCHEMA = {
  type: "object", additionalProperties: false, required: ["items", "summary"],
  properties: {
    summary: { type: "string" },
    items: { type: "array", items: {
      type: "object", additionalProperties: false,
      required: ["insurer", "name", "kind", "period_from", "period_to", "kinds", "rate", "tiers", "incl", "excl", "caps", "excl_self", "pay_month", "note", "parts", "stiers"],
      properties: {
        insurer: { type: "string" }, name: { type: "string" }, kind: { type: "string", enum: ["next", "w13", "streak"] },
        period_from: { type: "string" }, period_to: { type: "string" },
        kinds: { type: "array", items: { type: "string", enum: ["damage", "general", "life"] } },
        rate: { type: "number" },
        tiers: { type: "array", items: { type: "object", additionalProperties: false, required: ["min", "pay"], properties: { min: { type: "number" }, pay: { type: "number" } } } },
        incl: { type: "array", items: { type: "string" } }, excl: { type: "array", items: { type: "string" } },
        caps: { type: "array", items: { type: "object", additionalProperties: false, required: ["kw", "cap"], properties: { kw: { type: "string" }, cap: { type: "number" } } } },
        excl_self: { type: "boolean" }, pay_month: { type: "string" }, note: { type: "string" },
        parts: { type: "array", items: { type: "object", additionalProperties: false, required: ["from", "to"], properties: { from: { type: "string" }, to: { type: "string" } } } },
        stiers: { type: "array", items: { type: "object", additionalProperties: false, required: ["req", "pay"], properties: { req: { type: "array", items: { type: "number" } }, pay: { type: "number" } } } },
      } } },
  },
};
function incPrompt(doc: any, insurers: string[]) {
  return `너는 보험 GA 지점의 총무야. 첨부는 GA(에즈금융) '제휴사시책공지'에 올라온 보험사 시상안(시책표)이야.
글 제목: ${doc.post_title}
분류: ${doc.category} · 파일: ${doc.file_name} · 적용월(제목 기준): ${doc.month || "모름"}
${doc.body ? `글 본문:\n${String(doc.body).slice(0, 20000)}\n` : ""}
이 시상안에서 FC(설계사) 개인에게 주는 시상을 아래 앱 형식으로 뽑아 줘. 앱은 FC의 계약(보험사·상품명·월납보험료·계약일)으로 예상 시상금을 계산해.

형식 (항목 하나 = 보험사 하나의 시상 하나):
- insurer: 보험사 이름. 아래 '앱에 있는 보험사 이름' 중 같은 회사를 그대로 골라 써. 목록에 없으면 공식 이름(예: 삼성화재, DB손해보험). 전 보험사 공통(GA 자체 시상 등)이면 빈 문자열.
- name: 짧은 이름. 예: "삼성화재 12월 2주차 시상 300%"
- kind: next = 실적에 대해 다음 달 등 곧 지급하는 시상(월·주차 시상 대부분) / w13 = 13회차 유지 후 지급하는 시상 / streak = 여러 기간을 연속으로 각각 달성해야 하는 연속가동 시상
- period_from, period_to: 실적 인정 기간 YYYY-MM-DD (주차 시상은 그 주의 시작·끝)
- kinds: 대상 계약 종류. 손보 장기(인보험)=damage, 손보 일반(재물)=general, 생명보험=life
- rate: 실적(월납보험료) 대비 시상률 %. 구간표만 있으면 0
- tiers: 구간표 [{min: 실적 원 단위, pay: 시상금 원 단위}] — '10만원 이상 30만원' 같은 표. 구간이 '실적 × %' 방식이면 pay = min × % 로 환산. 없으면 []
- incl: 특정 상품만 대상이면 상품명에 들어갈 낱말들(예: ["펫"]), 아니면 []
- excl: 제외 상품 낱말들(예: ["실손","단체","태아"]) / caps: 건당 인정 한도 [{kw:"" 또는 상품 낱말, cap: 원}], 없으면 []
- excl_self: 본인계약 제외 문구가 있으면 true
- pay_month: 지급월 YYYY-MM 이 적혀 있으면, 없으면 ""
- note: FC가 알아야 할 조건 한 줄(예: "유지 2회차 확인 후 지급, 월납 3만원 이상") — 60자 이내
- streak 일 때만 parts(각 기간)와 stiers([{req:[기간별 필요 실적 원], pay: 시상금}]) 채우고, 아니면 [].

읽는 규칙 (에즈 시상안 전단지 기준):
- 지급 표시로 kind 정하기: '익월 지급', '익월' → next / '13차월 지급', '13회차 유지', '13회유지', '2차년도' → w13 / '연속가동', '브릿지', 'N~M월 연속 달성' → streak.
- 기간: 표에 적힌 날짜 그대로(예: 1주차(12/1~12/6) → 2026-12-01~2026-12-06, '1~30일' → 그달 1일~30일). '월간'이거나 날짜가 없으면 적용월 1일~말일.
- 주차별 표(행마다 1주차, 2주차 …)는 주차마다 항목을 하나씩 만들어.
- 'AZ', '기본 시상(AZ)'처럼 GA가 주는 시상도 그 쪽의 보험사 시상으로 넣어(insurer = 그 페이지의 보험사). AZ 공통 파일에서 '메리츠 특별시상'처럼 페이지마다 보험사가 다르면 페이지의 보험사로.
- 같은 시상(같은 보험사·지급·기간·구간표)이 여러 쪽에 반복되면 한 번만 넣어. 보험사 전단지와 AZ 페이지가 같은 내용을 반복하는 경우가 많아.
- 연속가동: parts = 각 기간, stiers = 행마다 {req: 기간별 필요 실적, pay}. 기간이 여럿인데 실적 칸이 하나면 모든 기간에 같은 금액. '연속 달성 OR 누계' 같은 선택지는 연속 달성 쪽만 넣고 note에 'OR 누계 …'를 적어.
- '최대 1,430%' 같은 머리 문구, 환수율 표, 차익거래 안내는 시상이 아니니 무시.
- 공통 기준·관리사항의 제외 상품(본인계약, 단체, 실손, 펫보험, 운전자 등)과 건당 인정 한도(예: 건당 최대 30만원, 운전자 10만원)는 그 파일의 모든 항목에 excl·excl_self·caps로 넣어. 단 펫보험 시상처럼 그 상품이 대상인 항목에는 그 상품을 excl에 넣지 말고 incl에 넣어.
- 특정 담보 포함 여부, 보장보험료 구성비처럼 계약의 보험사·상품명·월납보험료·계약일로 판단할 수 없는 조건만으로 정해지는 시상은 넣지 말고 summary에 '계산 불가: …'로 적어. 기본 조건은 계산되고 부가 조건만 그런 경우는 넣고 note에 조건을 적어.
- 재물보험(일반)은 kinds ["general"], 인보험(장기)은 ["damage"], 펫보험만 대상이면 kinds ["damage"] + incl ["펫"].

지킬 것:
- 숫자는 원 단위 정수. '만원'은 ×10000. 확실히 읽히지 않는 항목은 넣지 말고 summary에 '읽지 못함: …'으로 적어.
- 지점·GA 관리자 시상, 도입·리쿠르팅 시상, 수수료율표, 환수 안내처럼 FC 개인 실적 시상이 아닌 것은 넣지 마.
- 같은 보험사라도 기간이나 대상(장기/펫 등)이 다르면 항목을 나눠.
- summary: 이 파일에 무엇이 있었는지 한두 문장(한국어).

앱에 있는 보험사 이름: ${insurers.join(", ")}`;
}
function cleanItem(x: any) {
  const d = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || "")) && !isNaN(Date.parse(s));
  if (!x || !["next", "w13", "streak"].includes(x.kind) || !d(x.period_from) || !d(x.period_to) || x.period_to < x.period_from || !String(x.name || "").trim()) return null;
  const n = (v: any) => Math.max(0, Math.round(Number(v) || 0));
  const words = (a: any) => (Array.isArray(a) ? a : []).map((w: any) => String(w).trim()).filter(Boolean).slice(0, 20);
  const cfg: any = {
    kinds: (x.kinds || []).filter((k: string) => ["damage", "general", "life"].includes(k)), incl: words(x.incl), excl: words(x.excl),
    caps: (x.caps || []).map((c: any) => ({ kw: String(c.kw || "").trim(), cap: n(c.cap) })), excl_self: !!x.excl_self,
    note: String(x.note || "").slice(0, 120), auto: true,
  };
  if (!cfg.kinds.length) cfg.kinds = ["damage"];
  if (/^\d{4}-\d{2}$/.test(x.pay_month || "")) cfg.pay_month = x.pay_month;
  if (x.kind === "streak") {
    cfg.parts = (x.parts || []).filter((p: any) => d(p.from) && d(p.to));
    cfg.stiers = (x.stiers || []).map((t: any) => ({ req: (t.req || []).map(n), pay: n(t.pay) })).filter((t: any) => t.pay > 0 && t.req.length === cfg.parts.length);
    if (!cfg.parts.length || !cfg.stiers.length) return null;
  } else {
    cfg.rate = Math.max(0, Number(x.rate) || 0);
    cfg.tiers = (x.tiers || []).map((t: any) => ({ min: n(t.min), pay: n(t.pay) })).filter((t: any) => t.min > 0 && t.pay > 0).sort((a: any, b: any) => a.min - b.min);
    if (!cfg.rate && !cfg.tiers.length) return null;
  }
  return { insurer: String(x.insurer || "").trim().slice(0, 40), name: String(x.name).trim().slice(0, 80), kind: x.kind, period_from: x.period_from, period_to: x.period_to, config: cfg, active: true };
}
async function parseIncentiveDoc(doc: any, fromPage = 1, toPage = 0, pages = 1) {
  if (!AI_KEY) return { status: "manual", n: 0, note: "AI 키가 없어 자동으로 읽지 못함 — 원본 보고 직접 등록" };
  const content: any[] = [];
  if (doc.storage_path && /pdf|image\//.test(doc.mime)) {
    const { data: blob, error } = await sb.storage.from("ez-docs").download(doc.storage_path);
    if (error || !blob) throw new Error("원본을 못 불러옴: " + (error?.message || ""));
    const data = b64(await blob.arrayBuffer());
    content.push(doc.mime === "application/pdf"   // 같은 문서를 쪽 범위만 바꿔 여러 번 읽으므로 캐시
      ? { type: "document", source: { type: "base64", media_type: "application/pdf", data }, cache_control: { type: "ephemeral" } }
      : { type: "image", source: { type: "base64", media_type: doc.mime, data } });
  } else if (!/엑셀 내용/.test(doc.body || "")) return { status: "manual", n: 0, note: "자동으로 못 읽는 형식 — 원본 보고 직접 등록" };
  const { data: pol } = await sb.from("policies").select("insurer").gte("contract_date", addD(iso(kstNow()), -400)).limit(20000);
  const insurers = [...new Set((pol || []).map((p: any) => p.insurer).filter(Boolean))].sort() as string[];
  content.push({ type: "text", text: incPrompt(doc, insurers) });
  const ranged = doc.mime === "application/pdf" && pages > 1 && toPage >= fromPage;
  if (ranged) content.push({ type: "text", text: `이번에는 전체 ${pages}쪽 중 ${fromPage}~${toPage}쪽에 있는 시상만 뽑아. 다른 쪽은 보험사 이름·공통 기준(제외 상품·건당 한도·기간) 참고용으로만 봐. 다른 쪽에도 같은 시상이 있으면 그래도 이 쪽 것을 넣어(중복은 앱이 거름).` });
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": AI_KEY, "anthropic-version": "2023-06-01", "anthropic-beta": "server-side-fallback-2026-07-01", "content-type": "application/json" },
    body: JSON.stringify({ model: INC_MODEL, max_tokens: 32000, fallbacks: "default", output_config: { effort: "high", format: { type: "json_schema", schema: INC_SCHEMA } },
      messages: [{ role: "user", content }] }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`AI ${r.status}: ${j?.error?.message || ""}`.slice(0, 200));
  if (j.stop_reason === "refusal") return { status: "manual", n: 0, note: "AI가 읽기를 거절 — 직접 등록" };
  if (j.stop_reason === "max_tokens") throw new Error("표가 너무 길어 끝까지 못 읽음");
  const text = (j.content || []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("");
  const out = JSON.parse(text);
  const items = (out.items || []).map(cleanItem).filter(Boolean);
  // 다시 읽는 경우: 이 문서로 넣었던 자동 등록은 첫 조각에서 지우고 새로
  if (fromPage <= 1) await sb.from("incentives").delete().eq("config->>src_doc", doc.id);
  const { data: existing } = await sb.from("incentives").select("id,insurer,name,kind,period_from,period_to,config,active,created_at").gte("period_to", addD(iso(kstNow()), -120));
  const kindsKey = (c: any) => ((c?.kinds || ["damage"]) as string[]).slice().sort().join(",") + "|" + ((c?.incl || []) as string[]).slice().sort().join(",");
  const payKey = (c: any) => JSON.stringify([Number(c?.rate) || 0, (c?.tiers || []).map((t: any) => [t.min, t.pay]), (c?.stiers || []).map((t: any) => [t.req, t.pay]), (c?.parts || []).map((p: any) => [p.from, p.to])]);
  const sig = (e: any) => [e.insurer, e.kind, e.period_from, e.period_to, kindsKey(e.config), payKey(e.config)].join("~");
  const seen = new Set((existing || []).filter((e: any) => e.active !== false).map(sig));
  const rows: any[] = []; let skipped = 0, dup = 0;
  for (const it of items as any[]) {
    if (seen.has(sig(it))) { dup++; continue; }   // 다른 파일(AZ 공통·보험사 전단지)에 같은 시상이 이미 있음
    const sameSlot = (e: any) => e.insurer === it.insurer && e.kind === it.kind && kindsKey(e.config) === kindsKey(it.config) && e.period_from === it.period_from && e.period_to === it.period_to;
    if ((existing || []).some((e: any) => sameSlot(e) && !e.config?.auto && e.active !== false)) { skipped++; continue; }   // 사람이 직접 넣은 시책이 우선
    // 같은 이름·기간의 예전 자동 등록(이전 파일, '변경' 공지)은 끄고 새 파일 것을 씀
    const old = (existing || []).filter((e: any) => sameSlot(e) && e.config?.auto && e.config?.src_doc !== doc.id && e.name === it.name);
    if (old.length) await sb.from("incentives").update({ active: false }).in("id", old.map((e: any) => e.id));
    it.config.src_doc = doc.id; it.config.src = doc.file_name;
    seen.add(sig(it)); rows.push(it);
  }
  if (rows.length) { const { error } = await sb.from("incentives").insert(rows); if (error) throw new Error("시책 저장 실패: " + error.message); }
  const last = !ranged || toPage >= pages;
  const { count } = await sb.from("incentives").select("id", { count: "exact", head: true }).eq("config->>src_doc", doc.id);
  const prevNote = fromPage > 1 && doc.note && !/^읽기 실패/.test(doc.note) ? String(doc.note).replace(/^읽는 중 \d+\/\d+쪽 · /, "") + " / " : "";
  const note = prevNote + [String(out.summary || "").slice(0, 300), skipped ? `직접 등록된 시책과 겹쳐서 ${skipped}개는 넣지 않음` : "", dup ? `다른 파일과 같은 시상 ${dup}개는 한 번만` : ""].filter(Boolean).join(" · ");
  return { status: last ? "parsed" : "new", n: count ?? rows.length, chunk: rows.length, note: (last ? "" : `읽는 중 ${toPage}/${pages}쪽 · `) + note.slice(-1500) };
}
async function syncUser(req: Request) {
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: u } = await sb.auth.getUser(token);
  if (!u?.user) return null;
  const { data: me } = await sb.from("profiles").select("id,grade,is_owner,can_sync,active").eq("id", u.user.id).maybeSingle();
  return me?.active && (me.is_owner || me.can_sync || me.grade === "BM") ? me : null;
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
        ? { title: "메리츠 로그인이 풀렸어요", body: "공용 PC에서 메리츠 영업포탈을 다시 켜고 공용 코드로 로그인해 주세요\n그 전까지 동의서·보장분석 요청이 대기해요", url: APP, tag: "mz-login" }
        : body.kind === "mz_idle"
        ? { title: "메리츠 자동로그아웃 10분 전", body: "공용 PC 메리츠 화면의 '연장'을 눌러 주세요\n안 누르면 영업포탈이 닫혀 동의서·보장분석이 멈춰요", url: APP, tag: "mz-idle" }
        : login
        ? { title: "에즈 로그인이 풀렸어요", body: "동기화 PC에서 '5_에즈로그인' 실행 → 총무님 폰으로 온 인증번호 입력\n그 전까지 앱 계약 동기화가 멈춰요", url: APP, tag: "sync-login" }
        : { title: "에즈 동기화 실패", body: String(body.detail || "동기화 PC의 out\\pf_error.txt 를 확인해 주세요").slice(0, 160), url: APP, tag: "sync-error" };
      const r = await sendTo(ids, () => msg);
      return json({ people: ids.length, ...r });
    }
    if (body.action === "incentive_parse") {   // 동기화 PC·앱(다시 읽기): 에즈 시책표 하나를 읽어 자동 등록
      if (!(await syncUser(req))) return json({ error: "총무·운영자·지점장만 할 수 있어요" }, 403);
      const { data: doc } = await sb.from("ez_incentive_docs").select("*").eq("id", body.doc_id).maybeSingle();
      if (!doc) return json({ error: "시책표를 찾지 못했어요" }, 404);
      try {
        const pages = Math.max(1, Number(body.pages || doc.pages) || 1);
        const from = Math.max(1, Number(body.from_page) || 1), to = Math.min(pages, Number(body.to_page) || pages);
        const r: any = await parseIncentiveDoc(doc, from, to, pages);
        await sb.from("ez_incentive_docs").update({ status: r.status, n_items: r.n, note: r.note, parsed_at: new Date().toISOString() }).eq("id", doc.id);
        return json({ file: doc.file_name, items: r.n, chunk_items: r.chunk ?? r.n, status: r.status, note: r.note });
      } catch (e: any) {
        const msg = String(e?.message || e).slice(0, 200);
        await sb.from("ez_incentive_docs").update({ note: "읽기 실패: " + msg }).eq("id", doc.id);   // status 는 new 그대로 → 다음 동기화 때 다시
        return json({ error: msg, file: doc.file_name }, 500);
      }
    }
    if (body.action === "incentive_notify") {   // 동기화 PC: 새 시책표가 올라왔다고 운영자·총무에게 한 번
      if (!(await syncUser(req))) return json({ error: "권한이 없어요" }, 403);
      const { data: ppl } = await sb.from("profiles").select("id").eq("active", true).or("is_owner.eq.true,can_sync.eq.true,grade.eq.BM");
      const ids = (ppl || []).map((p: any) => p.id);
      const titles = (body.titles || []).slice(0, 2).map((t: string) => "· " + String(t).replace(/^\[시상안\]\s*/, "")).join("\n");
      const r = await sendTo(ids, () => ({ title: `에즈 시책표 새 파일 ${body.files || 0}개${body.items ? ` · 자동 등록 ${body.items}개` : ""}`,
        body: `${titles}\n시책·CANP › 시책에서 원본과 맞는지 확인해 주세요`, url: APP + "?tab=canp&f=canp", tag: "ez-sichaek" }));
      return json({ people: ids.length, ...r });
    }
    if (body.action === "push_notice" || body.action === "push_happycall" || body.action === "push_staff_req") {   // 앱: 공지·해피콜·총무 요청 알림 보내기 (권한 확인)
      const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
      const { data: u } = await sb.auth.getUser(token);
      if (!u?.user) return json({ error: "로그인이 필요해요" }, 401);
      const { data: me } = await sb.from("profiles").select("id,grade,is_owner,can_sync,is_secretary,active").eq("id", u.user.id).maybeSingle();
      const isBm = !!(me?.active && (me.is_owner || me.grade === "BM")), canSync = !!(me?.active && (me.is_owner || me.can_sync || me.is_secretary));   // 총무·비서
      const { data: ppl } = await sb.from("profiles").select("id,name,grade,team_id,is_owner,can_sync").eq("active", true);
      const P = ppl || [];
      if (body.action === "push_notice") {
        if (!(isBm || canSync)) return json({ error: "운영자·지점장·총무·비서만 보낼 수 있어요" }, 403);
        const { data: n } = await sb.from("notices").select("*").eq("id", body.notice_id).maybeSingle();
        if (!n) return json({ error: "공지를 찾지 못했어요" }, 404);
        if (!isBm && n.kind !== "notice") return json({ error: "총무·비서는 공지만 보낼 수 있어요" }, 403);
        const aud = String(n.audience || "all");
        let ids = P.filter((p: any) => aud === "all" || p.is_owner || p.grade === "BM" || (aud === "managers" && (p.grade === "SM" || p.grade === "스태프" || p.can_sync))
          || (aud.startsWith("team:") && p.team_id === aud.slice(5))).map((p: any) => p.id);
        if (body.remind) {   // 확인 안 한 영업조직에게만 다시
          const { data: ak } = await sb.from("notice_acks").select("member_id").eq("notice_id", n.id);
          const done = new Set((ak || []).map((a: any) => a.member_id));
          ids = P.filter((p: any) => ids.includes(p.id) && ["FC", "ASM", "SM"].includes(p.grade) && !done.has(p.id)).map((p: any) => p.id);
          const r = await sendTo(ids, () => ({ title: "확인해 주세요 · " + n.title, body: "아직 확인 안 한 공지예요. 열어 보고 '확인함'을 눌러 주세요", url: APP + "?notice=" + n.id, tag: "notice-" + n.id }));
          return json({ people: ids.length, ...r });
        }
        const first = String(n.body || "").split("\n").filter(Boolean).slice(0, 3).map((l: string) => l.replace(/^(NEW|UP|FIX)\s+/, "· ")).join("\n");
        const r = await sendTo(ids, () => ({ title: (n.kind === "patch" ? `업데이트 ${n.version || ""} · ` : "공지 · ") + n.title, body: (first || n.title) + (n.need_ack ? "\n열어 보고 '확인함'을 눌러 주세요" : ""), url: APP + "?notice=" + n.id, tag: "notice-" + n.id }));
        await sb.from("notices").update({ pushed_at: new Date().toISOString() }).eq("id", n.id);
        return json({ people: ids.length, ...r });
      }
      if (!(isBm || canSync)) return json({ error: "총무·비서·운영자·지점장만 보낼 수 있어요" }, 403);
      if (body.action === "push_staff_req") {   // 총무 취합(신청 받기)·확인 요청. remind=true 면 아직 안 한 사람에게만
        const { data: q } = await sb.from("staff_requests").select("*").eq("id", body.request_id).maybeSingle();
        if (!q) return json({ error: "요청을 찾지 못했어요" }, 404);
        const { data: its } = await sb.from("staff_request_items").select("member_id,status").eq("request_id", q.id);
        const I = its || [];
        const dl = q.deadline ? ` · 마감 ${kstLabel(q.deadline)}` : "";
        const url = APP + "?tab=home&req=" + q.id;
        let ids: string[];
        if (q.kind === "collect") {
          const aud = String(q.audience || "all");
          const applied = new Set(I.filter((i: any) => i.status === "applied" || i.status === "seen").map((i: any) => i.member_id));   // 신청 또는 '확인함'
          if (body.remind) { const { data: ap } = await sb.from("appointees").select("introducer_id").eq("round_id", q.id); (ap || []).forEach((a: any) => applied.add(a.introducer_id)); }
          ids = P.filter((p: any) => p.grade !== "스태프" && (aud === "all" || (aud === "managers" && p.grade === "SM") || (aud.startsWith("team:") && p.team_id === aud.slice(5))))
            .map((p: any) => p.id).filter((id: string) => !body.remind || !applied.has(id));
          const r = await sendTo(ids, () => ({ title: `${body.remind ? "마감 전 안내 · " : "신청 받아요 · "}${q.title}`, body: `${q.category}${dl}\n앱 홈 맨 위 '꼭 확인해 주세요'에서 신청하거나 '확인함'을 눌러 주세요`, url, tag: "req-" + q.id }));
          return json({ people: ids.length, ...r });
        }
        ids = I.filter((i: any) => i.status === "todo" || (!body.remind && i.status !== "cancelled")).map((i: any) => i.member_id);
        const r1 = await sendTo(ids, () => ({ title: `${body.remind ? "다시 안내 · " : "총무 요청 · "}${q.title}`, body: `${q.category}${dl}\n끝나면 앱 홈 맨 위에서 '완료했어요'를 눌러 주세요`, url, tag: "req-" + q.id }));
        const team: Record<string, number> = {}; ids.forEach(id => { const t = P.find((p: any) => p.id === id)?.team_id; if (t) team[t] = (team[t] || 0) + 1; });
        const sms = P.filter((p: any) => p.grade === "SM" && team[p.team_id] && !ids.includes(p.id));
        const r2 = await sendTo(sms.map((p: any) => p.id), id => { const t = P.find((p: any) => p.id === id)?.team_id; return { title: `우리 팀 ${team[t]}명 · ${q.title}`, body: `${q.category}${dl}\n팀원에게 한 번 더 알려 주세요`, url, tag: "req-sm-" + q.id }; });
        return json({ people: ids.length, sm: sms.length, ok: r1.ok + r2.ok, fail: r1.fail + r2.fail });
      }
      const { data: hcs } = await sb.from("happycalls").select("member_id,insurer,c_result,i_result,deadline").eq("status", "open").eq("insurer", body.insurer).not("member_id", "is", null);
      const by: Record<string, any[]> = {}; (hcs || []).forEach((h: any) => (by[h.member_id] = by[h.member_id] || []).push(h));
      const fcMsg = (id: string) => { const l = by[id]; if (!l) return null; const fix = l.filter((h: any) => /보완/.test(`${h.c_result}${h.i_result}`)).length; const dl = l.map((h: any) => h.deadline).filter(Boolean).sort()[0];
        return { title: `${body.insurer} 해피콜 미완료 ${l.length}건`, body: `${fix ? `보완요청 ${fix}건 포함 · ` : ""}마감 ${kstLabel(dl)}\n열어 보고 '확인함', 안내 끝나면 '완료했어요'를 눌러 주세요`, url: APP + "?tab=work&wv=hc", tag: "hc-" + body.insurer };
      };
      // SM: 우리 팀 미완료 요약
      const team: Record<string, number> = {}; Object.keys(by).forEach(id => { const t = P.find((p: any) => p.id === id)?.team_id; if (t) team[t] = (team[t] || 0) + by[id].length; });
      const smMsg: Record<string, any> = {}; P.filter((p: any) => p.grade === "SM" && team[p.team_id]).forEach((p: any) => { smMsg[p.id] = { title: `우리 팀 ${body.insurer} 해피콜 미완료 ${team[p.team_id]}건`, body: "우리 팀 › 해피콜에서 팀원별로 확인할 수 있어요", url: APP + "?tab=manage&f=hc", tag: "hc-sm-" + body.insurer }; });
      const r1 = await sendTo(Object.keys(by), fcMsg);
      const r2 = await sendTo(Object.keys(smMsg).filter(id => !by[id]), id => smMsg[id]);
      return json({ fc: Object.keys(by).length, sm: Object.keys(smMsg).length, ok: r1.ok + r2.ok, fail: r1.fail + r2.fail });
    }
    if (body.action === "sec_push") {   // 비서 업무 화면: 비서·운영자·지점장이 버튼으로 보내는 알림 (시험·시험비·위촉서류·미납·3W 등)
      const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
      const { data: u } = await sb.auth.getUser(token);
      if (!u?.user) return json({ error: "로그인이 필요해요" }, 401);
      const { data: me } = await sb.from("profiles").select("id,active,is_owner,grade,is_secretary,can_sync").eq("id", u.user.id).maybeSingle();
      if (!(me?.active && (me.is_secretary || me.is_owner || me.grade === "BM" || me.can_sync))) return json({ error: "비서·총무·운영자만 보낼 수 있어요" }, 403);
      const msgs = (Array.isArray(body.msgs) ? body.msgs : []).slice(0, 300);
      const { data: ppl } = await sb.from("profiles").select("id,name,grade,team_id").eq("active", true);
      const ok = new Set((ppl || []).map((p: any) => p.id));
      const smCopy: Record<string, { names: string[]; titles: Set<string> }> = {};   // 팀원에게 간 알림은 그 팀 SM에게도 (서정원 2026-12-04)
      let sent = 0, fail = 0, people = 0;
      for (const m of msgs) {
        const ids = [...new Set((Array.isArray(m.ids) ? m.ids : []).filter((id: string) => ok.has(id)))].slice(0, 300) as string[];
        if (!ids.length) continue;
        const title = String(m.title || "").slice(0, 60), text = String(m.body || "").slice(0, 400);
        const url = APP + (typeof m.url === "string" && m.url.startsWith("?") ? m.url : "");
        const r = await sendTo(ids, () => ({ title, body: text, url, tag: "sec-" + (m.key || body.key || Date.now()) }));
        sent += r.ok; fail += r.fail; people += ids.length;
        await sb.from("sec_sends").insert({ key: String(m.key || body.key || "").slice(0, 80) || null, kind: String(body.kind || "free").slice(0, 20), title, body: text, to_ids: ids, ok: r.ok, sent_by: me.id });
        ids.forEach(id => { const p = (ppl || []).find((x: any) => x.id === id); if (!p || !["FC", "ASM"].includes(p.grade) || !p.team_id) return;
          (ppl || []).filter((s: any) => s.grade === "SM" && s.team_id === p.team_id && !ids.includes(s.id)).forEach((s: any) => { const c = smCopy[s.id] = smCopy[s.id] || { names: [], titles: new Set() }; if (!c.names.includes(p.name)) c.names.push(p.name); c.titles.add(title); }); });
      }
      const smIds = Object.keys(smCopy);
      const r2 = await sendTo(smIds, id => { const c = smCopy[id]; const t = [...c.titles];
        return { title: `우리 팀 ${c.names.length}명에게 간 알림 · ${t[0]}${t.length > 1 ? ` 외 ${t.length - 1}건` : ""}`, body: `${c.names.slice(0, 6).join(", ")}${c.names.length > 6 ? ` 외 ${c.names.length - 6}명` : ""}\n팀원이 놓치지 않게 한 번 챙겨 주세요`, url: APP + "?tab=team&f=ack", tag: "sec-sm-" + (body.key || Date.now()) }; });
      return json({ people, ok: sent, fail, sm: smIds.length, sm_ok: r2.ok });
    }
    if (body.action === "sec_notify") {   // FC·SM → 비서: 새 요청·인증번호 도착 알림. 문구는 서버가 만듦(인증번호·고객 정보는 알림에 안 넣음)
      const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
      const { data: u } = await sb.auth.getUser(token);
      if (!u?.user) return json({ error: "로그인이 필요해요" }, 401);
      const { data: me } = await sb.from("profiles").select("id,name,active").eq("id", u.user.id).maybeSingle();
      if (!me?.active) return json({ error: "승인된 사용자만 보낼 수 있어요" }, 403);
      const KIND: Record<string, string> = { custreg: "고객등록", proposal: "가입제안서", application: "청약서", claim: "청구", etc: "기타 요청" };
      let title = "", text = "", tag = "", url = APP + "?tab=sec&sv=req";
      if (body.type === "req") {
        const { data: r } = await sb.from("sec_requests").select("id,kind,insurer,status").eq("id", body.id).eq("member_id", me.id).maybeSingle();
        if (!r || r.status !== "new") return json({ error: "요청을 찾지 못했어요" }, 404);
        title = `새 요청 · ${KIND[r.kind] || "요청"}`; text = `${me.name}${r.insurer ? " · " + r.insurer : ""} — 비서 업무 > 요청함에서 확인해 주세요.`; tag = "secreq-" + r.id;
      } else if (body.type === "file") {   // 054: FC가 진행 중 요청에 파일(보완 서류)을 더 붙임
        const { data: r } = await sb.from("sec_requests").select("id,kind,status").eq("id", body.id).eq("member_id", me.id).maybeSingle();
        if (!r || !["new", "doing", "hold"].includes(r.status)) return json({ error: "요청을 찾지 못했어요" }, 404);
        title = `파일 도착 · ${me.name}`; text = `${KIND[r.kind] || "요청"} 건에 파일이 추가됐어요. 요청함에서 확인해 주세요.`; tag = "secfile-" + r.id + "-" + Date.now();
      } else if (body.type === "otp") {
        const { data: o } = await sb.from("cred_otps").select("id,insurer").eq("id", body.id).eq("member_id", me.id).maybeSingle();
        if (!o) return json({ error: "인증번호를 찾지 못했어요" }, 404);
        title = `인증번호 도착 · ${me.name}`; text = `${o.insurer} 전산 인증번호예요. 10분 안에 요청함에서 열어 주세요.`; tag = "secotp-" + o.id;
      } else return json({ error: "알 수 없는 알림" }, 400);
      const { data: secs } = await sb.from("profiles").select("id").eq("active", true).eq("is_secretary", true);
      const ids = (secs || []).map((p: any) => p.id);
      if (!ids.length) return json({ people: 0, ok: 0, fail: 0 });
      const r = await sendTo(ids, () => ({ title, body: text, url, tag }));
      return json({ people: ids.length, ok: r.ok, fail: r.fail });
    }
    if (body.action === "claim_read") {   // 앱: 병원서류 AI 읽기 (로그인한 활성 사용자, 하루 40번). 서류·결과는 저장하지 않고 '누가 몇 장 읽었는지'만 기록
      const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
      const { data: u } = await sb.auth.getUser(token);
      if (!u?.user) return json({ error: "로그인이 필요해요" }, 401);
      const { data: me } = await sb.from("profiles").select("active,name").eq("id", u.user.id).maybeSingle();
      if (!me?.active) return json({ error: "승인된 사용자만 쓸 수 있어요" }, 403);
      const { data: quota, error: qe } = await sb.rpc("ai_quota_bucket", { p_member: u.user.id, p_bucket: "claim", p_max: 40 });
      if (!qe && quota === false) return json({ error: "서류 읽기는 하루 40번까지예요. 내일 다시 써 주세요" }, 429);
      const r = await claimRead(body.files);
      if (!r.error) await sb.from("audit_log").insert({ actor_id: u.user.id, actor_name: me.name || null, tbl: "claim_read", action: `AI_READ ${r.files}` });
      return json(r, r.error ? 400 : 200);
    }
    if (body.action === "counsel_read") {   // 앱: 상담자료 올리기 전 AI 분류·개인정보 확인 (하루 40번). 파일은 저장하지 않음
      const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
      const { data: u } = await sb.auth.getUser(token);
      if (!u?.user) return json({ error: "로그인이 필요해요" }, 401);
      const { data: me } = await sb.from("profiles").select("active").eq("id", u.user.id).maybeSingle();
      if (!me?.active) return json({ error: "승인된 사용자만 쓸 수 있어요" }, 403);
      const { data: quota, error: qe } = await sb.rpc("ai_quota_bucket", { p_member: u.user.id, p_bucket: "counsel", p_max: 40 });
      if (!qe && quota === false) return json({ error: "자료 올리기는 하루 40번까지예요. 내일 다시 해 주세요" }, 429);
      const r = await counselRead(body.file);
      return json(r, r.error ? 400 : 200);
    }
    if (body.action === "info_suggest") {   // 앱: 월요일 정보전달 AI 문구 추천 (로그인한 활성 사용자)
      const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
      const { data: u } = await sb.auth.getUser(token);
      if (!u?.user) return json({ error: "로그인이 필요해요" }, 401);
      const { data: me } = await sb.from("profiles").select("active").eq("id", u.user.id).maybeSingle();
      if (!me?.active) return json({ error: "승인된 사용자만 쓸 수 있어요" }, 403);
      const { data: quota, error: qe } = await sb.rpc("ai_quota_hit", { p_member: u.user.id, p_max: 30 });
      if (!qe && quota === false) return json({ error: "AI 문구 추천은 하루 30번까지예요. 내일 다시 써 주세요" }, 429);
      const r = await infoSuggest(body);
      return json(r, r.error ? 400 : 200);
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
    if (body.kind === "sec_file_purge") {   // 054: 보관 기간 지난 비서 요청 첨부파일(이미 키는 지워짐)을 저장소에서 지움
      const { data: paths, error } = await sb.rpc("sec_file_trash_list");
      if (error) return json({ error: error.message }, 500);
      const L = (paths || []).map((x: any) => typeof x === "string" ? x : x.sec_file_trash_list).filter(Boolean);
      let removed = 0;
      for (let i = 0; i < L.length; i += 100) {
        const part = L.slice(i, i + 100);
        const { error: e2 } = await sb.storage.from("sec-files").remove(part);
        if (!e2) { await sb.rpc("sec_file_trash_done", { p_paths: part }); removed += part.length; }
      }
      return json({ sec_file_purge: removed, left: L.length - removed });
    }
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
    if (kind === "event" && body.event === "trainee_msg") {   // 055: SM이 교육생에게 보낸 알림 → 교육생 폰으로
      const { data: m } = await sb.from("trainee_msgs").select("id,member_id,from_id,body").eq("id", body.id).maybeSingle();
      if (!m) return json({ skip: true });
      const { data: who } = await sb.from("profiles").select("name,grade").eq("id", m.from_id).maybeSingle();
      const r = await sendTo([m.member_id], () => ({ title: `${who?.name || ""} ${who?.grade || ""} · 교육생 트랙`, body: String(m.body).slice(0, 160), url: APP + "?tab=tr", tag: "tmsg-" + m.id }));
      return json({ event: "trainee_msg", ...r });
    }
    if (kind === "event" && body.event === "security") {   // 보안 알림(050): 많이 열람·권한 변경·이름/메리츠 사번 변경 → 운영자 폰으로
      const { data: a } = await sb.from("security_alerts").select("id,kind,detail").eq("id", body.id).maybeSingle();
      if (!a) return json({ skip: true });
      const { data: owners } = await sb.from("profiles").select("id").eq("is_owner", true).eq("active", true);
      const ids = (owners || []).map((x: any) => x.id);
      const label: Record<string, string> = { bulk_read: "민감정보 많이 열람", role_change: "권한 변경", name_change: "이름 변경", meritz_change: "메리츠 사번 변경" };
      const r = await sendTo(ids, () => ({ title: `보안 알림 · ${label[a.kind] || a.kind}`, body: String(a.detail || "").slice(0, 160), url: APP + "?tab=branch", tag: "sec-alert-" + a.id }));
      return json({ event: "security", ...r });
    }
    if (kind === "ack_ring") {   // 10분마다(시간대 상관없음): 확인 안 한 사람 폰을 다시 울림 (확인하면 멈춤, 서정원 2026-12-04)
      const { data: pend } = await sb.rpc("ack_pending_all");
      const by: Record<string, any[]> = {}; ((pend || []) as any[]).forEach(x => (by[x.member_id] = by[x.member_id] || []).push(x));
      const lab: Record<string, string> = { notice: "공지", collect: "취합", check: "확인 요청", hc: "해피콜" };
      const r = dry ? { ok: 0 } : await sendTo(Object.keys(by), id => { const l = by[id]; const chk = l.filter(x => x.type === "check").length;
        return { title: chk ? `확인 요청 ${chk}건${l.length > chk ? ` 외 ${l.length - chk}건` : ""} · 아직 안 했어요` : `확인해 주세요 · ${l.length}건`,
          body: l.slice(0, 3).map(x => `· ${lab[x.type]} ${x.title}`).join("\n") + "\n확인하면 이 알림이 멈춰요", url: APP + "?tab=home", tag: "ack-ring", sticky: true, ttl: 600 }; });
      return json({ kind, people: Object.keys(by).length, ...r });
    }
    if (kind === "ack_remind") {   // 매일(일 빼고) 09:10: SM에게 우리 팀 미확인 요약 (본인 알림은 ack_ring이 10분마다)
      const { data: pend } = await sb.rpc("ack_pending_all");
      const L = (pend || []) as any[];
      const { data: ppl } = await sb.from("profiles").select("id,name,grade,team_id").eq("active", true);
      const P = ppl || [];
      const by: Record<string, any[]> = {}; L.forEach(x => (by[x.member_id] = by[x.member_id] || []).push(x));
      const lab: Record<string, string> = { notice: "공지", collect: "취합", check: "확인 요청", hc: "해피콜" };
      const r1 = { ok: 0 }; void lab;
      const team: Record<string, Set<string>> = {}; Object.keys(by).forEach(id => { const t = P.find((p: any) => p.id === id)?.team_id; if (t) (team[t] = team[t] || new Set()).add(id); });
      const sms = P.filter((p: any) => p.grade === "SM" && team[p.team_id] && [...team[p.team_id]].some(id => id !== p.id));
      const r2 = dry ? { ok: 0 } : await sendTo(sms.map((p: any) => p.id), id => { const s = P.find((p: any) => p.id === id); const ids = [...team[s.team_id]].filter(x => x !== id);
        const names = ids.map(x => P.find((p: any) => p.id === x)?.name).filter(Boolean);
        return { title: `우리 팀 ${names.length}명 아직 확인 안 함`, body: `${names.slice(0, 6).join(", ")}${names.length > 6 ? ` 외 ${names.length - 6}명` : ""}\n우리 팀 › 확인 현황에서 누가 뭘 안 했는지 볼 수 있어요`, url: APP + "?tab=team&f=ack", tag: "ack-sm-" + today }; });
      return json({ kind, people: Object.keys(by).length, sm: sms.length, ok: r1.ok + r2.ok });
    }
    if (kind === "setup_remind") {   // 평일 08:40: 아직 안 한 설정이 있는 사람에게 한 번 (db/051, 앱 setup.js). 누르면 설정 안내가 바로 열림
      const { data: pend } = await sb.rpc("setup_pending_all");
      const L = (pend || []) as any[];
      const lab: Record<string, string> = { install: "홈 화면에 앱 추가", meritz: "메리츠 사번", cred: "보험사 전산 로그인 등록", car: "다이렉트 자동차보험 주소", lines: "총무 담당(생명·손해) 지정", fav: "즐겨찾기 메뉴" };
      const by: Record<string, string[]> = {}; L.forEach(x => { by[x.member_id] = x.items || []; });
      const r = dry ? { ok: 0 } : await sendTo(Object.keys(by), id => { const it = by[id]; if (!it?.length) return null;
        return { title: `앱 설정이 ${it.length}개 남았어요`, body: it.slice(0, 4).map(k => "· " + (lab[k] || k)).join("\n") + "\n누르면 하나씩 안내해 드려요", url: APP + "?setup=1", tag: "setup" }; });
      return json({ kind, people: L.length, ...r });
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
