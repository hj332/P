import { Suspense } from "react";
import { CaseInbox } from "@/components/teacher/CaseInbox";
import { TeacherShell } from "@/components/teacher/TeacherShell";
import { getTeacherInbox } from "../data";

// 지난 문의함 (교사) — 답변을 보낸 지 2일이 지난 문의. 업무함에서는 빠지고 여기서만 보인다.
export default function Page() {
  return (
    <Suspense fallback={<p className="p-6 text-muted">불러오는 중…</p>}>
      <Archive />
    </Suspense>
  );
}

async function Archive() {
  const { profile, cases, archived } = await getTeacherInbox();
  const newCount = cases.filter((c) => c.status === "NEW").length;

  return (
    <TeacherShell userName={profile.display_name} newCount={newCount} current="archive" archivedCount={archived.length}>
      <main className="px-8 pt-[30px] pb-12 max-[761px]:px-4 max-[761px]:pt-[22px] max-[761px]:pb-10">
        <span className="block text-sm text-muted">교사 · 지난 문의함</span>
        <h1 className="mt-1 mb-[18px] text-[30px] leading-[1.3] font-black tracking-[-0.8px] text-heading max-[761px]:text-[26px]">
          지난 문의 <span className="text-ai-bubble">{archived.length}건</span>
        </h1>
        <CaseInbox archive cases={archived} others={cases} />
      </main>
    </TeacherShell>
  );
}
