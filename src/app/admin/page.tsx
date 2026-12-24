import { Suspense } from "react";
import { CaseInbox } from "@/components/teacher/CaseInbox";
import { TeacherShell } from "@/components/teacher/TeacherShell";
import { SchoolStats } from "@/components/admin/SchoolStats";
import { canWriteReply } from "@/lib/cases";
import { todayLabel } from "@/lib/today";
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
  // "미확인"은 내가 아직 열지 않은 문의 (공유받은 사람마다 따로)
  const unseen = cases.filter((c) => !c.reply && !c.myViewedAt).length;
  const team = profile.role === "MANAGER";
  const toTeam = cases.filter((c) => canWriteReply(c, profile.role)).length; // 이관받아 민원대응팀이 답변할 문의
  const [count, label] = toTeam > 0 ? [toTeam, "직접 답변할 문의"] : [unseen, "새로 공유된 문의"];

  return (
    <TeacherShell area="admin" userName={profile.display_name} newCount={unseen} archivedCount={archived.length} showDocs={profile.role === "ADMIN"}>
      <main className="px-8 pt-[30px] pb-12 max-[761px]:px-4 max-[761px]:pt-[22px] max-[761px]:pb-10">
        <span className="block text-sm text-muted">
          {todayLabel()} · {team ? "민원대응팀" : "교장·교감"}
        </span>
        <h1 className="mt-1 mb-[18px] text-[30px] leading-[1.3] font-black tracking-[-0.8px] text-heading max-[761px]:text-[26px]">
          {count > 0 ? (
            <>
              {label}가 <span className="text-ai-bubble">{count}건</span> 있어요
            </>
          ) : (
            `${label}가 없어요`
          )}
        </h1>
        <CaseInbox cases={cases} others={archived} mode="admin" viewerRole={profile.role} />

        {stats && stats.periods.length > 0 && (
          <div className="mt-[34px]">
            <SchoolStats periods={stats.periods} trend={stats.trend} team={team} cases={[...cases, ...archived]} />
          </div>
        )}
      </main>
    </TeacherShell>
  );
}
