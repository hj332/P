import { Suspense, type ReactNode } from "react";

// "불러오는 중…" 은 상담 화면에 처음 들어올 때만 보인다.
// 새 상담(/parent/chat)에서 첫 답변을 받으면 주소가 /parent/chat/[id] 로 바뀌는데, 페이지마다 Suspense 를 두면
// 그 순간 화면 전체가 "불러오는 중…" 으로 바뀌었다가 돌아왔다 (2026-12-23 사용자 제보: 화면이 껌뻑거림).
// 두 화면이 함께 쓰는 여기에 두면, 다음 화면이 준비될 때까지 지금 화면이 그대로 남는다.
// (그래서 이 폴더의 page.tsx 에는 Suspense 를 두지 않고 instant = false 를 적는다)
export default function Layout({ children }: { children: ReactNode }) {
  return <Suspense fallback={<p className="p-6 text-muted">불러오는 중…</p>}>{children}</Suspense>;
}
