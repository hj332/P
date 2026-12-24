import "server-only";
import { requireRole } from "@/lib/auth";
import { homeroomClasses } from "@/lib/documents-data";
import { splitArchived, type CaseReply, type NoteTarget, type ShareNote } from "@/lib/cases";
import { parseSummary, type Summary } from "@/lib/summary";
import { parseRisk, type Risk } from "@/lib/risk";
import type { SchoolStatsData, StatsBundle, TrendData } from "@/lib/school-stats";
import { monthRange, statPeriods } from "@/lib/stat-periods";

// 교사 업무함·관리자 목록 데이터. 로그인한 사람의 권한(RLS)으로 읽으므로
//  - 교사: "학부모가 전달에 동의했고, 나에게 배정됐고, 내 학급 학생인" Case 만
//  - 교장·교감(ADMIN)·민원대응팀(MANAGER): "나와 공유된" Case 만 (담임 공유·이관, Level 2·3 → 민원대응팀, Level 3 → 교장·교감 자동 공유)
// 나온다. 상담 원문(conversations/messages)은 교사·관리자 정책이 없어 읽을 수 없다.

export type InboxCase = {
  id: string;
  status: string;
  createdAt: string;
  escalatedAt: string | null;
  sharedManagerAt: string | null; // 민원대응팀과 공유한 때 (DB 칸 이름은 예전 학년부장 시절 그대로)
  sharedAdminAt: string | null; // 교장·교감과 공유한 때
  transferredAt: string | null; // 민원대응팀으로 이관한 때 (0012) — 이관 후 답변은 민원대응팀
  // 이 화면을 보는 사람(담임 또는 공유받은 사람)이 이 문의를 처음 연 때. assignments RLS 가 내 배정만 돌려준다.
  myViewedAt: string | null;
  myLastViewedAt: string | null | undefined; // 마지막으로 연 때 (0017, "새 메모" 기준). undefined = 0017 전 DB
  studentName: string;
  classLabel: string | null;
  grade: number | null;
  opened: boolean; // 교직원 누군가 이미 열었는지 (통계의 확인 전 / 확인 중)
  summary: Summary | null;
  replies: CaseReply[]; // 보낸 순서. 첫 답변 + 추가 답변 (0019)
  reply: CaseReply | null; // 마지막으로 보낸 답변 (지난 문의함으로 옮기는 기준)
  notes: ShareNote[]; // 공유 메모 (case_share_notes RLS: 교직원만)
  risk: Risk | null; // AI 분류 (risk_assessments RLS: 교직원만). null = 아직 분류 전
};

type Supa = Awaited<ReturnType<typeof requireRole>>["supabase"];

const CASE_COLUMNS =
  "id, status, created_at, teacher_viewed_at, escalated_at, shared_manager_at, shared_admin_at, final_summary, students(name, classes(grade, class_no)), case_replies(body, author_name, created_at), assignments(*), case_share_notes(author_name, target, note, created_at), risk_assessments!risk_assessments_case_id_fkey(*)";

export async function loadCases(supabase: Supa, opts: { orderBy?: "created_at" | "escalated_at" } = {}) {
  const order = opts.orderBy ?? "created_at";
  let { data, error } = await supabase
    .from("cases")
    .select(`transferred_at, ${CASE_COLUMNS}`)
    .order(order, { ascending: false });
  // 0012(transferred_at)를 아직 실행하지 않은 DB
  if (error && error.message.includes("transferred_at")) {
    ({ data, error } = (await supabase.from("cases").select(CASE_COLUMNS).order(order, { ascending: false })) as unknown as {
      data: typeof data;
      error: typeof error;
    });
  }
  if (error) console.error("[cases]", error.message);

  return (data ?? []).map((c): InboxCase => {
    const st = c.students as unknown as { name: string; classes: { grade: number; class_no: number } | null } | null;
    const replies = (c.case_replies ?? []) as { body: string; author_name: string; created_at: string }[];
    const mine = (c.assignments ?? []) as { viewed_at: string | null; last_viewed_at?: string | null }[];
    const notes = ((c.case_share_notes ?? []) as { author_name: string; target: string; note: string; created_at: string }[])
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map((n) => ({ authorName: n.author_name, target: n.target as NoteTarget, note: n.note, createdAt: n.created_at }));
    const sent = replies
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map((r) => ({ body: r.body, authorName: r.author_name, createdAt: r.created_at }));
    return {
      id: c.id,
      status: c.status,
      createdAt: c.created_at,
      escalatedAt: c.escalated_at,
      sharedManagerAt: c.shared_manager_at,
      sharedAdminAt: c.shared_admin_at,
      transferredAt: (c as { transferred_at?: string | null }).transferred_at ?? null,
      myViewedAt: mine[0]?.viewed_at ?? null,
      myLastViewedAt: mine[0]?.last_viewed_at,
      studentName: st?.name ?? "학생",
      classLabel: st?.classes ? `${st.classes.grade}학년 ${st.classes.class_no}반` : null,
      grade: st?.classes?.grade ?? null,
      opened: !!c.teacher_viewed_at || mine.some((a) => a.viewed_at),
      summary: parseSummary(c.final_summary),
      replies: sent,
      reply: sent.at(-1) ?? null,
      notes,
      risk: parseRisk(c.risk_assessments),
    };
  });
}

export async function getTeacherInbox() {
  const { supabase, profile } = await requireRole(["TEACHER", "MANAGER"]);
  // requireRole() 이 connection() 으로 요청 시점 렌더링을 보장하므로 현재 시각을 써도 된다
  const [cases, classes] = await Promise.all([loadCases(supabase), homeroomClasses(supabase, profile.id)]);
  const { active, archived } = splitArchived(cases, Date.now());
  // 업무함 제목 위 "3학년 3반" (담임을 맡은 반이 없으면 null)
  return { profile, cases: active, archived, classLabel: classes.map((c) => c.label).join(", ") || null };
}

export async function getAdminCases({ withStats = true }: { withStats?: boolean } = {}) {
  const { supabase, profile } = await requireRole(["ADMIN", "MANAGER"]);
  const now = Date.now(); // requireRole() 이 connection() 으로 요청 시점 렌더링을 보장한다
  // 학교 익명 통계는 교장·교감·민원대응팀 (0014, DB 함수가 다시 확인한다. 0014 전 DB 면 민원대응팀은 통계 없이 목록만) — 기간별(이번 주/이번 달/이번 학기/전체)로 한 번에 불러 둔다
  // opened_case_ids: 나 말고 다른 교직원이 연 것까지 알아야 통계의 "확인 전/확인 중"과 목록이 맞는다 (0019, 없으면 담임·내가 연 것만)
  const [found, stats, opened] = await Promise.all([
    loadCases(supabase, { orderBy: "escalated_at" }),
    withStats ? loadPeriodStats(supabase, now) : Promise.resolve(null),
    withStats ? supabase.rpc("opened_case_ids") : Promise.resolve({ data: null }),
  ]);
  const openedIds = new Set((opened.data as string[] | null) ?? []);
  const cases = found.map((c) => (openedIds.has(c.id) ? { ...c, opened: true } : c));
  const { active, archived } = splitArchived(cases, now);
  return { profile, cases: active, archived, stats };
}

// 기간을 정해 school_stats(p_from, p_to) 를 부른다 (0010). 실패하면 null.
export async function loadSchoolStats(supabase: Supa, from: string | null, to: string | null) {
  const { data, error } = await supabase.rpc("school_stats", { p_from: from, p_to: to });
  if (error) {
    console.error("[school_stats]", error.message);
    return null;
  }
  return data as SchoolStatsData;
}

async function loadPeriodStats(supabase: Supa, now: number): Promise<StatsBundle | null> {
  const periods = statPeriods(now);
  const [all, before, trend] = await Promise.all([
    Promise.all(periods.map((p) => loadSchoolStats(supabase, p.from, p.to))),
    Promise.all(periods.map((p) => (p.prev ? loadSchoolStats(supabase, p.prev.from, p.prev.to) : null))),
    supabase.rpc("school_trend", { p_weeks: 8 }), // 0015 전 DB 면 오류 → 추이 칸만 숨긴다
  ]);
  if (all.every((s) => !s)) {
    // 0010 을 아직 실행하지 않은 DB: 예전 함수(인자 없음)로 전체 기간만
    const { data } = await supabase.rpc("school_stats");
    return data ? { periods: [{ ...periods[3], stats: data as SchoolStatsData, before: null }], trend: null } : null;
  }
  return {
    periods: periods.flatMap((p, i) => (all[i] ? [{ ...p, stats: all[i]!, before: before[i] }] : [])),
    trend: trend.error ? null : (trend.data as TrendData),
  };
}

// 월간 보고서 (교장·교감·민원대응팀) — "2026-11" 같은 달. 그 달 1일 ~ 다음 달 1일 (KST)
export async function getMonthlyReport(month: string | undefined) {
  const { supabase, profile } = await requireRole(["ADMIN", "MANAGER"]);
  const now = Date.now(); // requireRole() 이 connection() 으로 요청 시점 렌더링을 보장한다
  const r = monthRange(month, now);
  const [stats, school] = await Promise.all([
    r.isFuture ? Promise.resolve(null) : loadSchoolStats(supabase, r.from, r.to),
    supabase.from("schools").select("name").maybeSingle(),
  ]);
  return { profile, now, r, stats, schoolName: school.data?.name ?? "학교" };
}
