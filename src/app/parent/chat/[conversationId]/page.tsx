import { notFound } from "next/navigation";
import { GREETING } from "@/lib/ai/counselor-prompt";
import { hasReply } from "@/lib/cases";
import { ChatView } from "@/components/parent/ChatView";
import { ParentShell, ProgressPanel } from "@/components/parent/ParentShell";
import { formatKoreanDateTime, getConversation, getParentContext } from "../../data";

// 다음 화면이 준비될 때까지 지금 화면을 그대로 둔다 (../layout.tsx 설명 참고)
export const instant = false;

export default async function Page({ params }: PageProps<"/parent/chat/[conversationId]">) {
  const { conversationId } = await params;
  const { supabase, profile, schoolName, childList, conversations } = await getParentContext();
  // RLS: 다른 사람의 상담 id 를 넣으면 아무것도 나오지 않는다 → 404
  const conv = await getConversation(supabase, conversationId);
  if (!conv) notFound();

  return (
    <ParentShell
      schoolName={schoolName}
      userName={profile.display_name}
      status={conv.status}
      caseStatus={conv.caseStatus}
      conversations={conversations}
      currentId={conv.id}
      aside={<ProgressPanel status={conv.status} />}
    >
      <ChatView
        key={conv.id}
        greeting={GREETING}
        dateLabel={formatKoreanDateTime(conv.createdAt)}
        childList={childList}
        conversationId={conv.id}
        status={conv.status}
        initialMessages={conv.messages}
        replyHref={conv.caseId && hasReply(conv.caseStatus) ? `/parent/cases/${conv.caseId}` : null}
      />
    </ParentShell>
  );
}
