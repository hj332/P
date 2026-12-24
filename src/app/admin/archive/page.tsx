import { Suspense } from "react";
import { CaseInbox } from "@/components/teacher/CaseInbox";
import { TeacherShell } from "@/components/teacher/TeacherShell";
import { getAdminCases } from "../../teacher/data";

// 지난 문의함 (교장·교감·민원대응팀) — 공유받은 문의 중 답변을 보낸 지 2일이 지난 문의.
export default function Page() {
  return (
    <Suspense fallback={<p className="p-6 text-muted">불러오는 중…</p>}>
      <Archive />
    </Suspense>
  );
}

async function Archive() {
  const { profile, cases, archived } = await getAdminCases({ withStats: false });
  const unseen = cases.filter((c) => !c.reply && !c.myViewedAt).length;
  const roleLabel = profile.role === "MANAGER" ? "민원대응팀" : "교장·교감";

  return (
    <TeacherShell area="admin" userName={profile.display_name} newCount={unseen} current="archive" archivedCount={archived.length} showDocs={profile.role === "ADMIN"}>
      <main className="px-8 pt-[30px] pb-12 max-[761px]:px-4 max-[761px]:pt-[22px] max-[761px]:pb-10">
        <span className="block text-sm text-muted">{roleLabel} · 지난 문의함</span>
        <h1 className="mt-1 mb-[18px] text-[30px] leading-[1.3] font-black tracking-[-0.8px] text-heading max-[761px]:text-[26px]">
          지난 문의 <span className="text-ai-bubble">{archived.length}건</span>
        </h1>
        <CaseInbox archive cases={archived} others={cases} mode="admin" viewerRole={profile.role} />
      </main>
    </TeacherShell>
  );
}
