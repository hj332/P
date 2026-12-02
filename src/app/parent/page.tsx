import { redirect } from "next/navigation";

// /parent (로그인 직후 오는 곳) → 항상 새 상담 화면으로 보낸다.
// 예전 대화가 바로 열리지 않게 (2026-12-02 사용자 요청: 같은 기기에서 다른 사람이 볼 수 있음). 이전 상담은 "상담 내역"에서 직접 연다.
export default function Page(): never {
  redirect("/parent/chat");
}
