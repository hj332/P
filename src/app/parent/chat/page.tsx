import { GREETING } from "@/lib/ai/counselor-prompt";
import { ChatView } from "@/components/parent/ChatView";
import { ParentShell, ProgressPanel } from "@/components/parent/ParentShell";
import { getParentContext } from "../data";

// 다음 화면이 준비될 때까지 지금 화면을 그대로 둔다 (./layout.tsx 설명 참고)
export const instant = false;

// 새 상담. 첫 메시지를 보내는 순간 상담(conversation)이 만들어진다.
export default async function Page() {
  const { profile, schoolName, childList, conversations } = await getParentContext();

  return (
    <ParentShell
      schoolName={schoolName}
      userName={profile.display_name}
      status={null}
      conversations={conversations}
      currentId={null}
      aside={<ProgressPanel status={null} />}
    >
      {childList.length > 0 ? (
        <ChatView
          key="new"
          greeting={GREETING}
          dateLabel={null}
          childList={childList}
          conversationId={null}
          status={null}
          initialMessages={[]}
        />
      ) : (
        <p className="p-8 text-body">등록된 자녀가 없어요. 학교에 문의해 주세요.</p>
      )}
    </ParentShell>
  );
}
