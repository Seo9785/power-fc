// 파워지점 랭킹 알림 (Supabase Edge Function: rank-notify)
//  · 예약(pg_cron) 호출: { kind: 'weekly' | 'monthly' | 'monthly_final' } + 헤더 x-cron-secret
//  · 앱 호출: { action: 'init' } → 공개키 / { action: 'test' } (로그인 토큰) → 내 폰으로 테스트 알림
//  VAPID 키는 처음 실행 때 서버가 직접 만들어 push_config 에 저장 (사람이 키를 다루지 않음)
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";

// 새 키 방식(SUPABASE_SECRET_KEYS)과 예전 방식(SUPABASE_SERVICE_ROLE_KEY) 둘 다 지원
const SECRET = (() => { try { const j = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}"); return j.default || Object.values(j)[0] || ""; } catch { return ""; } })()
  || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const sb = createClient(Deno.env.get("SUPABASE_URL")!, SECRET as string, { auth: { persistSession: false } });
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-cron-secret", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
const APP = "https://seo9785.github.io/power-fc/";

async function config() {
  const { data, error } = await sb.from("push_config").select("k,v");
  if (error) throw new Error("설정 읽기 실패: " + error.message);
  const c: Record<string, string> = Object.fromEntries((data || []).map((r: any) => [r.k, r.v]));
  if (!c.vapid_public || !c.vapid_private) {
    const k = webpush.generateVAPIDKeys();
    const up = await sb.from("push_config").upsert([{ k: "vapid_public", v: k.publicKey }, { k: "vapid_private", v: k.privateKey }], { onConflict: "k", ignoreDuplicates: true });
    if (up.error) throw new Error("키 저장 실패: " + up.error.message);
    const again = await sb.from("push_config").select("k,v");
    Object.assign(c, Object.fromEntries((again.data || []).map((r: any) => [r.k, r.v])));
  }
  webpush.setVapidDetails("mailto:noreply@powerfc.app", c.vapid_public, c.vapid_private);
  return c;
}

// ---- 날짜 (한국 시간)
const kstNow = () => new Date(Date.now() + 9 * 3600e3);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addD = (d: Date, n: number) => new Date(d.getTime() + n * 864e5);
function lastWeek() { // 지난주 화~월
  const t = kstNow(); t.setUTCHours(0, 0, 0, 0);
  const back = (t.getUTCDay() - 2 + 7) % 7; const thisTue = addD(t, -back);
  return { from: iso(addD(thisTue, -7)), to: iso(addD(thisTue, -1)) };
}
function lastMonth() {
  const t = kstNow(); const s = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - 1, 1)); const e = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 0));
  return { from: iso(s), to: iso(e) };
}
const md = (s: string) => `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}`;
const man = (n: number) => { const v = Math.round(n / 1000) / 10; return (v % 1 ? v.toFixed(1) : String(v)) + "만"; };

type FC = { id: string; name: string; team: string | null; grade: string; cnt: number; canp: number };
type TM = { team: string; sm: string | null; members: number; cnt: number; canp: number };
const rankMap = <T>(rows: T[], key: (r: T) => number, id: (r: T) => string) => {
  const s = [...rows].sort((a, b) => key(b) - key(a)); const m: Record<string, number> = {};
  s.forEach((r) => { m[id(r)] = key(r) > 0 ? 1 + rows.filter(x => key(x) > key(r)).length : 0; }); return { sorted: s, m };   // 동점은 같은 순위
};

function build(kind: string, p: { from: string; to: string; label?: string }, data: { fc: FC[]; team: TM[] }, prev: { fc: FC[]; team: TM[] } | null) {
  const fcC = rankMap(data.fc, r => r.canp, r => r.id), fcN = rankMap(data.fc, r => r.cnt, r => r.id);
  const tmC = rankMap(data.team, r => r.canp, r => r.team), tmN = rankMap(data.team, r => r.cnt, r => r.team);
  const label = kind === "weekly" ? `위클리 랭킹 ${p.label ? p.label + " " : ""}(${md(p.from)}~${md(p.to)})` : `${Number(p.from.slice(5, 7))}월 먼슬리 랭킹${kind === "monthly_final" ? " 확정" : ""}`;
  const top = (r: any, f: (x: any) => string) => r ? f(r) : "-";
  const head = [
    `개인 CANP 1위 ${top(fcC.sorted[0], x => `${x.name} ${man(x.canp)}`)} · 건수 1위 ${top(fcN.sorted[0], x => `${x.name} ${x.cnt}건`)}`,
    `팀 CANP 1위 ${top(tmC.sorted[0], x => `${x.team} ${man(x.canp)}`)} · 건수 1위 ${top(tmN.sorted[0], x => `${x.team} ${x.cnt}건`)}`,
  ];
  // 확정: 1일 기록과 비교
  let pc: Record<string, number> = {}, pn: Record<string, number> = {}, tc: Record<string, number> = {}, tn: Record<string, number> = {}, changed = 0;
  if (kind === "monthly_final" && prev) {
    pc = rankMap(prev.fc, r => r.canp, r => r.id).m; pn = rankMap(prev.fc, r => r.cnt, r => r.id).m;
    tc = rankMap(prev.team, r => r.canp, r => r.team).m; tn = rankMap(prev.team, r => r.cnt, r => r.team).m;
    const pv = Object.fromEntries(prev.fc.map(x => [x.id, x]));
    changed = data.fc.filter(x => (pc[x.id] || 0) !== (fcC.m[x.id] || 0) || (pn[x.id] || 0) !== (fcN.m[x.id] || 0) || (pv[x.id] && (pv[x.id].canp !== x.canp || pv[x.id].cnt !== x.cnt))).length;
    head.unshift(changed ? `1일 발표 대비 ${changed}명 변동 (반송·철회 반영)` : "1일 발표와 변동 없음");
  }
  const arrow = (a?: number, b?: number) => a && b && a !== b ? ` (${a}위→${b}위)` : "";
  return (member: { id: string; grade: string; team: string | null }) => {
    const lines = [...head];
    if (fcC.m[member.id] !== undefined && member.grade !== "BM" && member.grade !== "스태프") {
      const me = data.fc.find(x => x.id === member.id)!;
      lines.push(me.cnt || me.canp
        ? `내 순위 CANP ${fcC.m[member.id]}위${arrow(pc[member.id], fcC.m[member.id])} · 건수 ${fcN.m[member.id]}위${arrow(pn[member.id], fcN.m[member.id])} (${me.cnt}건 ${man(me.canp)})`
        : "내 실적 없음");
    }
    if (member.grade === "SM" && member.team && tmC.m[member.team] !== undefined) {
      lines.push(`우리 팀 CANP ${tmC.m[member.team]}위${arrow(tc[member.team], tmC.m[member.team])} · 건수 ${tmN.m[member.team]}위${arrow(tn[member.team], tmN.m[member.team])}`);
    }
    const q = kind === "weekly" ? `?tab=rank&week=${p.from}` : `?tab=rank&month=${p.from.slice(0, 7)}`;
    return { title: `파워지점 ${label}`, body: lines.join("\n"), url: APP + q, tag: `${kind}-${p.from}` };
  };
}

async function sendTo(memberIds: string[] | null, msgFor: (m: any) => any) {
  let q = sb.from("push_subs").select("id,member_id,endpoint,p256dh,auth,fails");
  if (memberIds) q = q.in("member_id", memberIds);
  const { data: subs } = await q;
  const ids = [...new Set((subs || []).map((s: any) => s.member_id))];
  const { data: people } = ids.length ? await sb.from("profiles").select("id,grade,team_id,active,teams(name)").in("id", ids) : { data: [] };
  const P: Record<string, any> = Object.fromEntries((people || []).map((p: any) => [p.id, { id: p.id, grade: p.grade, team: p.teams?.name || null, active: p.active }]));
  let ok = 0, gone = 0, fail = 0;
  await Promise.all((subs || []).map(async (s: any) => {
    const m = P[s.member_id]; if (!m || !m.active) return;
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(msgFor(m)), { TTL: 60 * 60 * 24 });
      ok++; await sb.from("push_subs").update({ last_ok: new Date().toISOString(), fails: 0 }).eq("id", s.id);
    } catch (e: any) {
      if (e?.statusCode === 404 || e?.statusCode === 410) { gone++; await sb.from("push_subs").delete().eq("id", s.id); }
      else { fail++; await sb.from("push_subs").update({ fails: (s.fails || 0) + 1 }).eq("id", s.id); }
    }
  }));
  return { ok, gone, fail, subs: (subs || []).length };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const body = await req.json().catch(() => ({}));
    const c = await config();
    if (body.action === "init") return json({ publicKey: c.vapid_public });
    if (body.action === "test") {   // 앱에서 '테스트 알림' — 로그인한 본인 폰으로만
      const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
      const { data: u } = await sb.auth.getUser(token);
      if (!u?.user) return json({ error: "로그인이 필요해요" }, 401);
      const r = await sendTo([u.user.id], () => ({ title: "파워지점 알림 테스트", body: "이 폰으로 랭킹 알림이 와요.\n매주 화 12시 위클리 · 매월 1일 먼슬리 · 20일 확정", url: APP + "?tab=rank", tag: "test" }));
      return json(r);
    }
    if (req.headers.get("x-cron-secret") !== c.cron_secret) return json({ error: "forbidden" }, 403);
    const kind = body.kind;
    if (kind === "signup") {   // 가입 신청 → 운영자(서정원) + FC면 소속 팀 SM 폰으로
      const { data: pr } = await sb.from("profiles").select("name,requested_grade,active,team_id").eq("id", body.member_id).maybeSingle();
      if (!pr || pr.active) return json({ skip: true });
      const g = ({ FC: "FC", SM: "SM", BM: "지점장", "스태프": "총무" } as Record<string, string>)[pr.requested_grade || "FC"] || "FC";
      const { data: owners } = await sb.from("profiles").select("id").eq("is_owner", true).eq("active", true);
      const isFc = (pr.requested_grade || "FC") === "FC";
      const { data: sms } = isFc && pr.team_id ? await sb.from("profiles").select("id").eq("grade", "SM").eq("team_id", pr.team_id).eq("active", true).is("left_at", null) : { data: [] as any[] };
      const ownerIds = (owners || []).map((x: any) => x.id), smIds = (sms || []).map((x: any) => x.id).filter((id: string) => !ownerIds.includes(id));
      const none = { ok: 0, fail: 0 };
      const r1 = !ownerIds.length ? none : await sendTo(ownerIds, () => ({ title: "파워지점 가입 승인 요청", body: `${pr.name}님이 ${g}(으)로 가입을 신청했어요.\n눌러서 팀원 관리에서 승인해 주세요`, url: APP + "?tab=manage&f=pending", tag: "signup-" + body.member_id }));
      const r2 = !smIds.length ? none : await sendTo(smIds, () => ({ title: `우리 팀 가입 신청 · ${pr.name}`, body: `${pr.name}님이 FC로 가입을 신청했어요.\n눌러서 우리 팀 › 팀원 › 승인 대기에서 승인해 주세요`, url: APP + "?tab=team&f=pending", tag: "signup-" + body.member_id }));
      return json({ owners: ownerIds.length, sms: smIds.length, ok: r1.ok + r2.ok, fail: r1.fail + r2.fail });
    }
    if (!["weekly", "monthly", "monthly_final"].includes(kind)) return json({ error: "kind" }, 400);
    let p: { from: string; to: string; label?: string } = kind === "weekly" ? lastWeek() : lastMonth();
    if (kind === "weekly") {   // 주차 캘린더(week_calendar) 기준: 오늘 전에 끝난 가장 최근 주(화~월)
      const today = iso(kstNow());
      const { data: wk } = await sb.from("week_calendar").select("start_date,end_date,label").lt("end_date", today).order("end_date", { ascending: false }).limit(1);
      if (wk && wk[0]) p = { from: wk[0].start_date, to: wk[0].end_date, label: wk[0].label };
    }
    const { data: snap, error } = await sb.rpc("rank_snapshot_take", { p_kind: kind, p_from: p.from, p_to: p.to });
    if (error) return json({ error: error.message }, 500);
    const msgFor = build(kind, p, snap.data, snap.prev);
    const r = body.dry ? { dry: true, sample: msgFor({ id: "", grade: "BM", team: null }) } : await sendTo(null, msgFor);
    return json({ kind, period: p, ...r });
  } catch (e: any) {
    return json({ error: String(e?.message || e) }, 500);
  }
});
