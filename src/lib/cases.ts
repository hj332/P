// 학교에 전달된 문의(Case)의 상태와 선생님 답변. 교사·관리자·학부모 화면이 함께 쓴다.
// DB: cases.status (case_status), case_replies (0003_replies_escalation.sql)
//
// 흐름: NEW → TEACHER_REVIEWING → (관리자와 공유 시 ESCALATED → ADMIN_REVIEWING) → RESOLVED(답변) → CLOSED(학부모 확인)

export type CaseReply = { body: string; authorName: string; createdAt: string };

export const REPLY_MAX = 4000;
export const EXTRA_REPLY_MAX = 2; // 추가 답변은 문의당 2번까지 (DB 함수 add_case_reply, 0019)

// 교사·관리자 화면의 상태 표시
export const CASE_STATUS: Record<string, { label: string; fg: string }> = {
  NEW: { label: "미확인", fg: "text-warn-fg" },
  // 담임이 열어 봤지만 아직 답변 전. 업무함의 [답변 대기] 와 같은 뜻이라 이름을 맞췄다 (2026-12-24)
  TEACHER_REVIEWING: { label: "답변 대기", fg: "text-ok-fg" },
  ESCALATED: { label: "관리자 공유", fg: "text-[#4B3A84]" },
  ADMIN_REVIEWING: { label: "관리자 확인 중", fg: "text-[#4B3A84]" },
  RESOLVED: { label: "답변 완료", fg: "text-muted" },
  CLOSED: { label: "학부모 확인 완료", fg: "text-muted" },
};

export function caseStatusOf(status: string) {
  return CASE_STATUS[status] ?? { label: status, fg: "text-muted" };
}

// 답변을 보낼 수 있는 상태 (DB 함수 reply_to_case 와 같은 기준)
export function canReply(status: string) {
  return ["NEW", "TEACHER_REVIEWING", "ESCALATED", "ADMIN_REVIEWING"].includes(status);
}

// 공유 대상 (DB 함수 escalate_case 의 p_target)
export type ShareTarget = "MANAGER" | "ADMIN";
// MANAGER = 민원대응팀 (학교 단위, 2026-12-02 학년부장에서 바뀜 — DB 역할 이름은 그대로)
export const SHARE_TARGETS: Record<ShareTarget, { label: string; who: string }> = {
  MANAGER: { label: "민원대응팀에", who: "민원대응팀" },
  ADMIN: { label: "교장·교감 선생님께", who: "교장·교감 선생님" },
};

// 공유할 때 남긴 메모 (교직원만 봄)
// 메모 받는 사람: 공유 대상(민원대응팀·교장교감) + 담임 (교장·교감이 담임에게 남기는 메모, 0007)
export type NoteTarget = ShareTarget | "TEACHER";
export const NOTE_TO: Record<NoteTarget, string> = {
  TEACHER: "담임 선생님",
  MANAGER: "민원대응팀",
  ADMIN: "교장·교감 선생님",
};
export type ShareNote = { authorName: string; target: NoteTarget; note: string; createdAt: string };

// 보는 사람이 아직 공유할 수 있는 대상 (DB 함수 escalate_case 와 같은 기준)
//   담임: 답변 전이면 민원대응팀·교장교감 각각 한 번 / 민원대응팀: 교장·교감에게만 / 교장·교감: 없음
export function shareableTargets(
  c: { status: string; sharedManagerAt: string | null; sharedAdminAt: string | null },
  viewerRole: string,
) {
  if (!canReply(c.status)) return [] as ShareTarget[];
  const out: ShareTarget[] = [];
  if (viewerRole === "TEACHER" && !c.sharedManagerAt) out.push("MANAGER");
  if ((viewerRole === "TEACHER" || viewerRole === "MANAGER") && !c.sharedAdminAt) out.push("ADMIN");
  return out;
}

// 학부모 화면: 누구와 함께 확인한 문의인지
export function sharedWithLabel(sharedManagerAt: string | null, sharedAdminAt: string | null) {
  const who = [sharedManagerAt && "민원대응팀", sharedAdminAt && "교장·교감 선생님"].filter(Boolean);
  return who.length ? who.join(", ") : null;
}

// [민원대응팀으로 이관] (0012 transfer_case): 담임만, 답변 전, 한 번. 이관하면 답변은 민원대응팀이 한다.
export function canTransfer(c: { status: string; transferredAt: string | null }, viewerRole: string) {
  return viewerRole === "TEACHER" && canReply(c.status) && !c.transferredAt;
}

// 이 화면을 보는 사람이 답변을 쓸 수 있는가 (DB 함수 reply_to_case 와 같은 기준)
//   담임: 이관 전 / 민원대응팀: 이관 후 / 교장·교감: 없음
export function canWriteReply(c: { status: string; transferredAt: string | null }, viewerRole: string) {
  if (!canReply(c.status)) return false;
  if (viewerRole === "TEACHER") return !c.transferredAt;
  if (viewerRole === "MANAGER") return !!c.transferredAt;
  return false;
}

// [추가 답변 보내기] 를 쓸 수 있는가 (DB 함수 add_case_reply 와 같은 기준, 0019)
//   첫 답변을 맡은 쪽(담임, 이관했으면 민원대응팀)만, 학부모가 [답변 잘 받았어요]를 누르기 전까지, 2번까지
export function canAddReply(c: { status: string; transferredAt: string | null; replies: CaseReply[] }, viewerRole: string) {
  if (c.status !== "RESOLVED" || c.replies.length === 0 || c.replies.length > EXTRA_REPLY_MAX) return false;
  return viewerRole === (c.transferredAt ? "MANAGER" : "TEACHER");
}

// 메모를 보낼 수 있는 상대 (DB 함수 add_case_note 와 같은 기준, 0016·0018)
//   교장·교감: 담임·민원대응팀 / 민원대응팀: 담임, 그리고 이미 공유된 문의면 교장·교감 / 담임: 이미 공유된 상대에게만
export function noteTargets(c: { sharedManagerAt: string | null; sharedAdminAt: string | null }, viewerRole: string): NoteTarget[] {
  if (viewerRole === "ADMIN") return ["TEACHER", "MANAGER"];
  if (viewerRole === "MANAGER") return c.sharedAdminAt ? ["TEACHER", "ADMIN"] : ["TEACHER"];
  if (viewerRole === "TEACHER") return [...(c.sharedManagerAt ? ["MANAGER" as const] : []), ...(c.sharedAdminAt ? ["ADMIN" as const] : [])];
  return [];
}

// 나에게 온 메모 중 마지막으로 연 뒤에 온 것 → 목록의 "새 메모" (0017). undefined = 0017 전 DB 라 알 수 없음 → 표시하지 않는다.
export function newNotesOf(notes: ShareNote[], lastViewedAt: string | null | undefined, viewerRole: string) {
  if (lastViewedAt === undefined) return [];
  return notes.filter((n) => n.target === viewerRole && (!lastViewedAt || Date.parse(n.createdAt) > Date.parse(lastViewedAt)));
}

export function hasReply(status: string | null | undefined) {
  return status === "RESOLVED" || status === "CLOSED";
}

// 답변 초안에서 선생님이 채워야 하는 [빈칸] 이 남아 있는지
export const BLANK_PATTERN = /\[[^\[\]\n]{1,80}\]/;

// "11.20 (금) 15:10" (한국 시간)
export function formatCaseTime(iso: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("ko-KR", {
      timeZone: "Asia/Seoul",
      month: "2-digit",
      day: "2-digit",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    })
      .formatToParts(new Date(iso))
      .map((p) => [p.type, p.value]),
  );
  return `${parts.month}.${parts.day} (${parts.weekday}) ${parts.hour}:${parts.minute}`;
}

// 답변을 보낸 지 2일이 지난 문의는 "지난 문의함"으로 옮긴다 (사용자 요청 2026-11-24)
export const ARCHIVE_AFTER_MS = 2 * 24 * 60 * 60 * 1000;

export function splitArchived<T extends { reply: { createdAt: string } | null }>(cases: T[], now: number) {
  const isArchived = (c: T) => !!c.reply && now - Date.parse(c.reply.createdAt) >= ARCHIVE_AFTER_MS;
  return { active: cases.filter((c) => !isArchived(c)), archived: cases.filter(isArchived) };
}
