import { Suspense } from "react";
import { InboxView } from "@/components/teacher/InboxView";
import { Kpi, TeacherShell } from "@/components/teacher/TeacherShell";
import { SchoolStats } from "@/components/admin/SchoolStats";
import { getAdminCases } from "../teacher/data";

// 공유받은 문의 목록 — 교장·교감(ADMIN)·민원대응팀(MANAGER)에게 공유된 문의만 보인다 (DB RLS).
//   민원대응팀: 담임 공유·이관 + Level 2·3 자동 공유 (0012) / 교장·교감: 공유 + Level 3 자동 공유 (0013)
// 아래에 학교 익명 통계(school_stats)도 보인다 — 교장·교감·민원대응팀 (0014) (v2 B, D: 기간·주제 분야·월간 보고서). 특이민원·반복은 건수만, 내용은 공유받은 문의만.
export default function Page() {
  return (
    <Suspense fallback={<p className="p-6 text-muted">불러오는 중…</p>}>
      <AdminList />
    </Suspense>
  );
}

async function AdminList() {
  const { profile, cases, archived, stats } = await getAdminCases();
  // "확인 전"은 내가 아직 열지 않은 문의 (공유받은 사람마다 따로)
  const unseen = cases.filter((c) => !c.reply && !c.myViewedAt).length;
  const waiting = cases.filter((c) => !c.reply).length;
  const team = profile.role === "MANAGER";
  const roleLabel = team ? "민원대응팀" : "교장·교감";
  const toTeam = cases.filter((c) => c.transferredAt && !c.reply).length;

  return (
    <TeacherShell area="admin" userName={profile.display_name} newCount={unseen} archivedCount={archived.length} showDocs={profile.role === "ADMIN"}>
      <main className="flex flex-col gap-[26px] px-4 pt-[30px] pb-12 sm:px-8">
        <div className="flex flex-col gap-1.5">
          <span className="text-sm text-muted">{roleLabel} · {team ? "민원·관리자 총괄 필요 문의" : "공유받은 문의"}</span>
          <h1 className="m-0 text-[26px] font-black tracking-[-0.8px] text-heading sm:text-[32px]">
            {profile.display_name}, 새로 공유된 문의가 <span className="text-ai-bubble">{unseen}건</span> 있어요
          </h1>
          <p className="m-0 text-[15px] text-[#4D6157]">
            {team
              ? "민원(Level 2)·관리자 총괄 필요(Level 3)로 분류된 문의는 자동으로, 그 밖에는 담임 선생님이 공유한 문의가 와요. 답변은 담임 선생님이 보내고, 담임 선생님이 이관한 문의는 민원대응팀이 답변해요."
              : "관리자 총괄 필요(Level 3)로 분류된 문의는 자동으로, 그 밖에는 담임 선생님·민원대응팀이 함께 확인을 요청한 문의가 와요. 답변은 담임 선생님(이관된 문의는 민원대응팀)이 보내요."}
          </p>
        </div>

        <div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-3.5">
          <Kpi dark label="공유받은 문의" value={cases.length} sub={`답변 대기 ${waiting} · 답변 완료 ${cases.length - waiting}`} />
          <Kpi label="확인 전" value={unseen} sub="아직 열어 보지 않은 문의" />
          {team ? (
            <Kpi label="이관받은 문의" value={toTeam} sub="민원대응팀이 답변할 문의" />
          ) : (
            <Kpi label="답변 대기" value={waiting} sub="아직 답변하지 않은 문의" />
          )}
        </div>

        <InboxView cases={cases} others={archived} mode="admin" viewerRole={profile.role} />

        {stats && stats.periods.length > 0 && <SchoolStats periods={stats.periods} trend={stats.trend} team={team} />}
      </main>
    </TeacherShell>
  );
}
