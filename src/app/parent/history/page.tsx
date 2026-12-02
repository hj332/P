import { Suspense } from "react";
import Link from "next/link";
import { Icon } from "@/components/brand/icons";
import { ConversationGroups, EmergencyFootnote, ParentShell } from "@/components/parent/ParentShell";
import { getParentContext } from "../data";

// 지난 상담 (2026-12-02 사용자 요청: 첫 화면의 [지난 상담 보기]에서 오는 곳)
// 로그인 직후에는 이전 대화를 바로 열지 않고, 학부모가 이 목록에서 직접 골라 연다.
export default function Page() {
  return (
    <Suspense fallback={<p className="p-6 text-muted">불러오는 중…</p>}>
      <History />
    </Suspense>
  );
}

async function History() {
  const { profile, schoolName, conversations } = await getParentContext();
  return (
    <ParentShell schoolName={schoolName} userName={profile.display_name} status={null} conversations={conversations} currentId={null}>
      <main className="mx-auto box-border flex w-full max-w-[860px] flex-col gap-6 px-4 pt-7 pb-14 sm:px-10 sm:pt-8">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-col gap-1.5">
            <span className="text-sm text-muted">{profile.display_name}</span>
            <h2 className="m-0 text-[26px] font-black tracking-[-0.8px] text-heading sm:text-[32px]">지난 상담</h2>
            <p className="m-0 text-[15px] text-body">상담 내역은 학부모님만 볼 수 있어요. 선생님 답변이 온 상담은 누르면 답변 화면으로 가요.</p>
          </div>
          <Link
            href="/parent/chat"
            className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-deep-green px-4 text-[15px] font-bold text-white"
          >
            <Icon name="chat" size={16} />새 상담
          </Link>
        </div>
        <ConversationGroups conversations={conversations} />
        <EmergencyFootnote />
      </main>
    </ParentShell>
  );
}
