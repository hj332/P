import { Suspense } from "react";
import { TeacherInbox } from "@/components/teacher/TeacherInbox";
import { TeacherShell } from "@/components/teacher/TeacherShell";
import { getTeacherInbox } from "../data";

// 교사 업무함 (design/ondam-update/reference, 2026-12-24)
export default function Page() {
  return (
    <Suspense fallback={<p className="p-6 text-muted">불러오는 중…</p>}>
      <Inbox />
    </Suspense>
  );
}

async function Inbox() {
  const { profile, cases, archived, classLabel } = await getTeacherInbox();
  const newCount = cases.filter((c) => c.status === "NEW").length;
  // 답변할 문의 = 미확인 + 답변 대기 (답변 완료가 아닌 문의)
  const todo = cases.filter((c) => c.status !== "RESOLVED" && c.status !== "CLOSED").length;
  const today = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    month: "long",
    day: "numeric",
    weekday: "short",
  }).format(new Date());

  return (
    <TeacherShell userName={profile.display_name} newCount={newCount} archivedCount={archived.length}>
      <main className="px-8 pt-[30px] pb-12 max-[761px]:px-4 max-[761px]:pt-[22px] max-[761px]:pb-10">
        <span className="block text-sm text-muted">
          {today}
          {classLabel && ` · ${classLabel}`}
        </span>
        <h1 className="mt-1 mb-[18px] text-[30px] leading-[1.3] font-black tracking-[-0.8px] text-heading max-[761px]:text-[26px]">
          {todo > 0 ? (
            <>
              답변할 문의가 <span className="text-ai-bubble">{todo}건</span> 있어요
            </>
          ) : (
            "답변할 문의가 없어요"
          )}
        </h1>
        {/* 상태(미확인→답변 대기→답변 완료)가 바뀌어도 다시 만들지 않는다 → 열람 기록이 두 번 남지 않고, 쓰던 답변도 유지된다 */}
        <TeacherInbox cases={cases} others={archived} />
      </main>
    </TeacherShell>
  );
}
