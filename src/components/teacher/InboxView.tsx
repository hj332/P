"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Icon, type IconName } from "@/components/brand/icons";
import type { InboxCase } from "@/app/teacher/data";
import { addCaseNote, escalateCase, generateReplyDraft, sendReply, transferCase } from "@/app/teacher/actions";
import {
  BLANK_PATTERN,
  REPLY_MAX,
  SHARE_TARGETS,
  canReply,
  canTransfer,
  canWriteReply,
  caseStatusOf,
  formatCaseTime,
  newNotesOf,
  noteTargets,
  shareableTargets,
  NOTE_TO,
  type NoteTarget,
  type ShareNote,
  type ShareTarget,
} from "@/lib/cases";
import { LEVEL_LABEL, legalLabels, levelChip, repeatEscalated, signalLabels, specialLabels, type Risk } from "@/lib/risk";

export type Mode = "teacher" | "admin";
export type Filter = "all" | "new" | "waiting" | "done";

// 필터 이름과 기준 (미확인 → 답변 대기 → 답변 완료)
// 공유받은 사람(교장·교감, 민원대응팀)의 "미확인/답변 대기"는 Case 상태가 아니라 내가 열었는지(myViewedAt)로 정한다.
// (둘 다에게 공유됐을 때 한 사람이 열었다고 다른 사람 화면까지 "답변 대기"가 되지 않게)
export const FILTERS: Record<Mode, { key: Filter; label: string; match: (c: InboxCase) => boolean }[]> = {
  teacher: [
    { key: "all", label: "전체", match: () => true },
    { key: "new", label: "미확인", match: (c) => c.status === "NEW" },
    { key: "waiting", label: "답변 대기", match: (c) => ["TEACHER_REVIEWING", "ESCALATED", "ADMIN_REVIEWING"].includes(c.status) },
    { key: "done", label: "답변 완료", match: (c) => c.status === "RESOLVED" || c.status === "CLOSED" },
  ],
  admin: [
    { key: "all", label: "전체", match: () => true },
    { key: "new", label: "미확인", match: (c) => !c.reply && !c.myViewedAt },
    { key: "waiting", label: "답변 대기", match: (c) => !c.reply && !!c.myViewedAt },
    { key: "done", label: "답변 완료", match: (c) => !!c.reply },
  ],
};

// 목록의 상태 표시. 공유받은 사람 화면에서는 "내가 열었는지" 기준, 직접 답변할 문의는 "답변 필요".
export function statusFor(c: InboxCase, mode: Mode, mustReply = false) {
  if (mode === "teacher" || c.reply) return caseStatusOf(c.status);
  if (mustReply) return { label: "답변 필요", fg: "text-[#4B3A84]" };
  return c.myViewedAt ? { label: "답변 대기", fg: "text-ok-fg" } : { label: "미확인", fg: "text-warn-fg" };
}

// 상세를 실제로 열었을 때만 열람 기록을 남긴다 (같은 Case 는 화면에 있는 동안 한 번만, 그 뒤 새 메모가 오면 한 번 더)
export function useOpenLog(selected: InboxCase | null, mode: Mode, viewerRole: string) {
  const router = useRouter();
  const logged = useRef(new Set<string>());
  useEffect(() => {
    if (!selected) return;
    const memo = newNotesOf(selected.notes, selected.myLastViewedAt, viewerRole).at(-1)?.createdAt;
    // 기록한 메모 시각까지 기억한다 → 같은 메모로 두 번 기록하지 않는다
    const key = memo ? `${selected.id} ${memo}` : selected.id;
    if (logged.current.has(key)) return;
    logged.current.add(selected.id).add(key);
    // 미확인 → 답변 대기로 바뀌거나 "새 메모" 표시가 사라지는 경우에만 다시 불러온다
    const willChange = !!memo || (mode === "teacher" ? selected.status === "NEW" : !selected.myViewedAt);
    fetch(`/${mode}/cases/${selected.id}/open`, { method: "POST" })
      .then(async (r) => {
        // classified: 아직 분류 안 된 문의를 서버가 방금 AI 로 분류함 → 결과를 보여 주려고 다시 불러온다
        const body = (await r.json().catch(() => ({}))) as { classified?: boolean };
        if (r.ok && (willChange || body.classified)) router.refresh();
      })
      .catch(() => {
        // 네트워크 실패면 다음에 다시 시도
        logged.current.delete(selected.id);
        logged.current.delete(key);
      });
  }, [selected, router, mode, viewerRole]);
}

// 지난 문의함의 목록 + 상세 카드 (교사, 민원대응팀·교장교감 mode="admin"). 업무함은 CaseInbox.
export function InboxView({
  cases,
  mode = "teacher",
  viewerRole = "TEACHER",
  empty,
  others = [],
}: {
  cases: InboxCase[];
  mode?: Mode;
  // 보는 사람의 역할 (MANAGER = 민원대응팀이면 교장·교감에게 공유 버튼, 이관받은 문의의 답변 작성이 생긴다)
  viewerRole?: string;
  // 목록이 비었을 때 문구 (지난 문의함 등)
  empty?: { title: string; body: string };
  // 이 목록에는 없지만 반복 문의의 "이전 문의" 제목을 찾을 때 쓸 다른 목록 (업무함 ↔ 지난 문의함)
  others?: InboxCase[];
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  // 처음에는 아무것도 열지 않는다. 목록에서 직접 눌렀을 때만 상세를 열고 열람 기록을 남긴다.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const detailRef = useRef<HTMLDivElement>(null);
  const filters = FILTERS[mode];

  const visible = useMemo(() => {
    const q = query.trim();
    const match = filters.find((f) => f.key === filter)?.match ?? (() => true);
    return cases.filter((c) => {
      if (!match(c)) return false;
      if (!q) return true;
      return c.studentName.includes(q) || (c.summary?.topic ?? "").includes(q);
    });
  }, [cases, filter, filters, query]);

  const selected = cases.find((c) => c.id === selectedId) ?? null;

  useOpenLog(selected, mode, viewerRole);

  function pick(id: string) {
    setSelectedId(id);
    // 좁은 화면에서는 상세가 목록 아래에 있으므로 그쪽으로 스크롤한다
    if (window.innerWidth < 1024) {
      requestAnimationFrame(() => detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
    }
  }

  if (cases.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-3xl border border-line bg-white p-10 text-center">
        <span className="flex size-16 items-center justify-center rounded-full bg-parent-bubble text-deep-green">
          <Icon name="fileText" size={30} />
        </span>
        <h2 className="m-0 text-xl font-black text-heading">
          {empty?.title ?? (mode === "admin" ? "공유받은 문의가 없어요" : "아직 전달된 문의가 없어요")}
        </h2>
        <p className="m-0 text-[15px] text-body">
          {empty?.body ??
            (mode === "admin"
              ? viewerRole === "MANAGER"
                ? "민원(Level 2)·관리자 총괄 필요(Level 3)로 분류된 문의와 담임 선생님이 공유·이관한 문의가 이곳에 나타나요."
                : "관리자 총괄 필요(Level 3)로 분류된 문의와 담임 선생님·민원대응팀이 공유한 문의가 이곳에 나타나요."
              : "학부모님이 요약을 확인하고 전달에 동의하면 이곳에 나타나요.")}
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-start gap-5">
      {/* 목록 */}
      <section aria-label="문의 목록" className="flex max-w-[420px] min-w-0 flex-[1_1_320px] flex-col gap-2.5">
        <label className="flex min-h-11 items-center gap-2.5 rounded-xl bg-white px-3.5 text-muted ring-1 ring-[#E3EEDD]">
          <Icon name="search" size={18} />
          <span className="sr-only">문의 검색</span>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="학생 이름, 상담 주제로 검색"
            className="min-w-0 flex-1 border-0 bg-transparent text-[15px] text-ink outline-none placeholder:text-[#7A8A82]"
          />
        </label>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="상태로 거르기">
          {filters.map((f) => (
            <button
              key={f.key}
              type="button"
              aria-pressed={filter === f.key}
              onClick={() => setFilter(f.key)}
              className={
                "min-h-[38px] rounded-full px-3.5 text-sm " +
                (filter === f.key ? "bg-deep-green font-bold text-white" : "border border-[#DDE9D6] bg-white text-body")
              }
            >
              {f.label} {cases.filter((c) => f.match(c)).length}
            </button>
          ))}
        </div>

        {visible.map((c) => {
          const active = c.id === selectedId;
          const st = statusFor(c, mode);
          return (
            <button
              key={c.id}
              type="button"
              aria-pressed={active}
              onClick={() => pick(c.id)}
              className={
                "flex w-full flex-col gap-2.5 rounded-[18px] bg-white p-[18px] text-left text-ink " +
                (active ? "border-2 border-ai-bubble shadow-[0_10px_24px_rgba(15,77,58,0.10)]" : "border border-line hover:border-[#CFE3C4]")
              }
            >
              <span className="flex items-center justify-between gap-2">
                {mode === "admin" ? (
                  <span className="inline-flex items-center gap-1.5 rounded-lg bg-[#EFEAFB] px-2.5 py-0.5 text-xs font-bold text-[#4B3A84]">
                    <Icon name="share" size={14} />
                    공유받은 문의
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-lg bg-ok-bg px-2.5 py-0.5 text-xs font-bold text-ok-fg">
                    <Icon name="circleCheck" size={14} />
                    학부모 전달 동의
                  </span>
                )}
                <span className="text-xs text-muted">{formatCaseTime(mode === "admin" && c.escalatedAt ? c.escalatedAt : c.createdAt)}</span>
              </span>
              <strong className="text-[17px] font-bold">{c.summary?.topic ?? "상담 요청"}</strong>
              {c.risk && <RiskChips r={c.risk} />}
              <span className="flex items-center justify-between text-[13px] text-[#4D6157]">
                <span>
                  {c.classLabel ? `${c.classLabel} ` : ""}
                  {c.studentName} 학부모
                </span>
                <span className={`font-bold ${st.fg}`}>{st.label}</span>
              </span>
            </button>
          );
        })}
        {visible.length === 0 && <p className="m-0 p-4 text-center text-sm text-muted">조건에 맞는 문의가 없어요.</p>}

        <p className="m-0 mt-1 flex gap-2 text-[13px] leading-[1.6] text-muted">
          <span className="flex pt-0.5">
            <Icon name="info" size={16} />
          </span>
          {mode === "admin"
            ? viewerRole === "MANAGER"
              ? "문의는 먼저 담임 선생님께 가요. 민원·관리자 총괄 필요 문의는 민원대응팀에도 자동으로 보이고, 이관받은 문의는 민원대응팀이 답변해요."
              : "공유받지 않은 문의는 교장·교감 선생님께 보이지 않아요. (관리자 총괄 필요(Level 3) 문의는 자동으로 보여요)"
            : "학부모가 ‘상담만 종료’한 대화는 업무함에 나타나지 않아요."}
        </p>
      </section>

      {/* 상세 카드 */}
      <div ref={detailRef} className="flex min-w-0 flex-[999_1_480px] scroll-mt-4">
        {selected ? (
          // key: 다른 문의를 열면 작성 중이던 답변 상태를 새로 시작한다
          <CaseDetail key={selected.id} c={selected} cases={[...cases, ...others]} mode={mode} viewerRole={viewerRole} />
        ) : (
          <div className="flex w-full flex-col items-center gap-3 rounded-3xl border border-dashed border-[#CFE3C4] bg-white px-6 py-14 text-center">
            <span className="flex size-14 items-center justify-center rounded-full bg-parent-bubble text-deep-green">
              <Icon name="fileText" size={26} />
            </span>
            <p className="m-0 text-[17px] font-bold text-heading">목록에서 문의를 선택해 주세요</p>
            <p className="m-0 text-sm text-muted">
              {mode === "admin" ? "문의를 열면 ‘관리자 확인 중’으로 바뀌고 열람 기록이 남아요." : "문의를 열면 열람 기록이 남아요."}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

export function CaseDetail({ c, cases, mode, viewerRole }: { c: InboxCase; cases: InboxCase[]; mode: Mode; viewerRole: string }) {
  const s = c.summary;
  const role = mode === "teacher" ? "TEACHER" : viewerRole;
  // 열면 바로 "읽음"이 되므로, 열기 전 시각을 기억해 두고 이 화면을 보는 동안은 새 메모를 계속 표시한다
  const [seenUntil] = useState(c.myLastViewedAt);
  const fresh = newNotesOf(c.notes, seenUntil, role);
  const notesRef = useRef<HTMLDivElement>(null);
  const targets = shareableTargets(c, role);
  return (
    <article aria-label="문의 상세" className="w-full min-w-0 overflow-hidden rounded-3xl border border-line bg-white">
      <div className="flex flex-wrap items-start justify-between gap-3.5 border-b border-[#EEF4EA] px-5 py-6 sm:px-[30px]">
        <div className="flex flex-col gap-2">
          <h2 className="m-0 text-2xl font-black tracking-[-0.5px] sm:text-[26px]">{s?.topic ?? "상담 요청"}</h2>
          <span className="text-[15px] text-[#4D6157]">
            {c.classLabel ? `${c.classLabel} ` : ""}
            {c.studentName} 학부모 · 접수 {formatCaseTime(c.createdAt)}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          <span className="inline-flex items-center gap-2 rounded-xl bg-ok-bg px-3.5 py-2 text-sm font-bold text-ok-fg">
            <Icon name="circleCheck" size={18} />
            학부모 전달 동의함
          </span>
          {(
            [
              ["MANAGER", c.sharedManagerAt],
              ["ADMIN", c.sharedAdminAt],
            ] as [ShareTarget, string | null][]
          ).map(([t, at]) =>
            at ? (
              <span
                key={t}
                className="inline-flex items-center gap-2 rounded-xl bg-[#EFEAFB] px-3.5 py-2 text-sm font-bold text-[#4B3A84]"
              >
                <Icon name="share" size={18} />
                {SHARE_TARGETS[t].who}과 공유함 · {formatCaseTime(at)}
                {/* Level 3 은 분류 직후 교장·교감에게도 자동으로 보인다 (0013) */}
                {t === "ADMIN" && (c.risk?.level ?? 1) >= 3 && " (Level 3 · 자동)"}
                {/* Level 2·3 은 분류 직후 민원대응팀에 자동으로 보인다 (0012) */}
                {t === "MANAGER" && !c.transferredAt && (c.risk?.level ?? 1) >= 2 && " (Level 2·3 · 자동)"}
              </span>
            ) : null,
          )}
          {c.transferredAt && (
            <span className="inline-flex items-center gap-2 rounded-xl bg-[#4B3A84] px-3.5 py-2 text-sm font-bold text-white">
              <Icon name="send" size={18} />
              민원대응팀으로 이관함 · {formatCaseTime(c.transferredAt)}
            </span>
          )}
          {fresh.length > 0 && (
            <button
              type="button"
              onClick={() => notesRef.current?.scrollIntoView({ behavior: "smooth", block: "center" })}
              className="inline-flex min-h-9 items-center gap-2 rounded-xl border-[1.5px] border-[#4B3A84] bg-white px-3.5 py-1.5 text-sm font-bold text-[#4B3A84] outline-offset-2 outline-[#3F8A2E] focus-visible:outline-3"
            >
              <Icon name="message" size={18} />새 메모 {fresh.length}건 보기
            </button>
          )}
        </div>
      </div>

      {s ? (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-4 px-5 py-6 sm:px-[30px]">
          <Box full tone="soft" icon="fileText" label="있었던 일 (학부모가 확인한 사실)" labelClass="text-ok-fg" text={s.facts} large />
          <Box icon="heart" label="학부모가 특히 우려하는 부분" labelClass="text-[#4B3A84]" text={s.interpretation} />
          <Box icon="chat" label="학부모 요청사항" labelClass="text-warn-fg" text={s.requests} />
          <Box full tone="dashed" icon="search" label="아직 확인되지 않은 부분" labelClass="text-body" text={s.unknowns} />
          {s.guidance && (
            <Box full icon="info" label="AI 안내 내용 (상담 중 AI가 학부모님께 안내한 것)" labelClass="text-body" text={s.guidance} />
          )}
        </div>
      ) : (
        <p className="m-0 px-[30px] py-6 text-body">요약을 불러오지 못했어요.</p>
      )}

      <RiskBox c={c} cases={cases} mode={mode} />
      <RelatedDocs caseId={c.id} mode={mode} />
      {/* 교사: 관련 학교 자료 칸과 그 아래(답변 작성·보낸 답변 등)를 24px 띄운다 */}
      {mode === "teacher" && <div className="h-6" />}

      {c.notes.length > 0 && (
        <div ref={notesRef}>
          <ShareNotes c={c} fresh={fresh} />
        </div>
      )}

      {c.reply ? (
        <SentReply c={c} />
      ) : canWriteReply(c, role) ? (
        <>
          {mode === "admin" && (
            <p className="m-0 mx-5 mb-3 flex items-center gap-2 rounded-2xl bg-[#F5F2FD] px-5 py-3 text-[15px] text-[#4B3A84] sm:mx-[30px]">
              <Icon name="send" size={18} />
              담임 선생님이 민원대응팀으로 이관한 문의예요. 답변은 민원대응팀이 학부모님께 보내요.
            </p>
          )}
          <ReplyComposer c={c} />
        </>
      ) : c.transferredAt && canReply(c.status) ? (
        <p className="m-0 mx-5 mb-6 flex items-center gap-2 rounded-2xl bg-bg-soft px-5 py-4 text-[15px] text-body sm:mx-[30px]">
          <Icon name="clock" size={18} />
          {mode === "teacher"
            ? "민원대응팀으로 이관했어요. 답변은 민원대응팀이 학부모님께 보내요."
            : "민원대응팀이 답변을 준비하고 있어요."}
        </p>
      ) : mode === "admin" ? (
        <p className="m-0 mx-5 mb-6 flex items-center gap-2 rounded-2xl bg-bg-soft px-5 py-4 text-[15px] text-body sm:mx-[30px]">
          <Icon name="clock" size={18} />
          담임 선생님이 답변을 준비하고 있어요. 답변은 담임 선생님이 학부모님께 보내요.
        </p>
      ) : null}

      {/* 담임 본인을 문제 삼는 아동학대·폭력·성폭력 주장 (0011). 0013 부터 Level 3 이라 교장·교감에게 자동 공유됨 (예외 없음, 사용자 결정 2026-12-02) */}
      {mode === "teacher" && c.risk?.teacherClaim && !c.reply && (
        <p className="mx-5 mt-5 mb-0 flex items-start gap-2 rounded-2xl border border-[#D9D0F2] bg-[#F5F2FD] px-4 py-3 text-sm leading-[1.6] text-[#4B3A84] sm:mx-[30px]">
          <Icon name="share" size={16} />
          {c.sharedAdminAt
            ? "담임 선생님 본인을 문제 삼는 주장이 담긴 문의예요. 교장·교감 선생님께도 자동으로 보여, 학교가 함께 대응할 수 있어요(교원지위법상 교육감 의견 제출 등)."
            : "교장·교감 선생님과 공유하면 학교가 함께 대응할 수 있어요(교원지위법상 교육감 의견 제출 등)."}
        </p>
      )}
      {targets.length > 0 && <SharePanel c={c} targets={targets} asManager={mode === "admin"} />}
      {mode === "teacher" && canTransfer(c, "TEACHER") && <TransferPanel c={c} />}
      {mode === "admin" && <NotePanel c={c} targets={noteTargets(c, viewerRole)} />}

      <div className="flex items-center gap-2 border-t border-[#EEF4EA] bg-[#FAFCF8] px-5 py-3.5 text-xs text-muted sm:px-[30px]">
        <Icon name="lock" size={14} />
        학부모가 확인한 요약만 표시됩니다 · 대화 원문은 볼 수 없어요 · 열람 기록이 남아요
      </div>
    </article>
  );
}

function SentReply({ c }: { c: InboxCase }) {
  const r = c.reply!;
  return (
    <section aria-label="보낸 답변" className="mx-5 mb-6 flex flex-col gap-2.5 rounded-2xl border border-[#CFE3C4] bg-[#F6FAF2] px-5 py-[18px] sm:mx-[30px]">
      <span className="flex flex-wrap items-center justify-between gap-2">
        <strong className="flex items-center gap-2 text-[15px] text-ok-fg">
          <Icon name="send" size={18} />
          보낸 답변 · {r.authorName}
        </strong>
        <span className="text-xs text-muted">{formatCaseTime(r.createdAt)}</span>
      </span>
      <p className="m-0 text-[15px] leading-[1.8] whitespace-pre-wrap">{r.body}</p>
      <span className={"flex items-center gap-1.5 text-sm font-bold " + (c.status === "CLOSED" ? "text-ok-fg" : "text-muted")}>
        <Icon name={c.status === "CLOSED" ? "circleCheck" : "clock"} size={16} />
        {c.status === "CLOSED" ? "학부모님이 ‘답변 잘 받았어요’를 눌렀어요" : "학부모님이 아직 답변을 확인하지 않았어요"}
      </span>
    </section>
  );
}

// 답변 작성 + AI 답변 초안
function ReplyComposer({ c }: { c: InboxCase }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState("");
  const [fromDraft, setFromDraft] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blankWarned, setBlankWarned] = useState(false);
  const [drafting, startDraft] = useTransition();
  const [sending, startSend] = useTransition();
  // 브라우저 확인 창(window.confirm)은 앱 안 브라우저 등에서 막히거나 바로 닫힐 수 있어 화면 안에서 묻는다
  const [asking, setAsking] = useState<"draft" | "clear" | null>(null);
  const busy = drafting || sending;

  function clearComposer() {
    setOpen(false);
    setBody("");
    setFromDraft(false);
    setBlankWarned(false);
    setError(null);
    setAsking(null);
  }

  function getDraft(force = false) {
    if (body.trim() && !force) {
      setAsking("draft");
      return;
    }
    setAsking(null);
    setError(null);
    setOpen(true);
    startDraft(async () => {
      const res = await generateReplyDraft(c.id);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setBody(res.draft);
      setFromDraft(true);
      setBlankWarned(false);
    });
  }

  function send() {
    const text = body.trim();
    if (!text) {
      setError("답변 내용을 입력해 주세요.");
      return;
    }
    // 초안의 [빈칸]이 남아 있으면 한 번 알려 준다. 한 번 더 누르면 보낸다.
    if (BLANK_PATTERN.test(text) && !blankWarned) {
      setBlankWarned(true);
      setError(null);
      return;
    }
    setError(null);
    startSend(async () => {
      const res = await sendReply(c.id, text);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      router.refresh();
    });
  }

  const blank = body.match(BLANK_PATTERN)?.[0];

  return (
    <section aria-label="답변 작성" className="flex flex-col gap-3 px-5 pb-[26px] sm:px-[30px]">
      {open && (
        <div className="flex flex-col gap-2.5 rounded-2xl border border-[#CFE3C4] bg-bg-soft px-5 py-[18px]">
          <span className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor={`reply-${c.id}`} className="flex items-center gap-2 text-[15px] font-bold text-ok-fg">
              <Icon name={fromDraft ? "sparkles" : "pencil"} size={18} />
              {fromDraft ? "AI 답변 초안 · 고쳐서 보내 주세요" : "답변 작성"}
            </label>
            <span className="text-xs text-muted">
              {fromDraft ? "그대로 보내지지 않아요 · [대괄호] 부분은 선생님이 채워 주세요" : `${body.length} / ${REPLY_MAX}자`}
            </span>
          </span>
          <textarea
            id={`reply-${c.id}`}
            value={body}
            onChange={(e) => {
              setBody(e.target.value);
              setBlankWarned(false);
            }}
            maxLength={REPLY_MAX}
            rows={11}
            disabled={drafting || sending}
            placeholder={drafting ? "AI가 요약을 바탕으로 초안을 쓰고 있어요…" : "학부모님께 보낼 답변을 써 주세요."}
            className="min-h-[220px] w-full resize-y rounded-xl border-[1.5px] border-[#D6E5CF] bg-white px-4 py-3 text-[15px] leading-[1.8] text-ink outline-leaf disabled:bg-[#F6F9F3]"
          />
          {fromDraft && (
            <p className="m-0 text-[13px] leading-[1.6] text-muted">
              AI 초안은 학부모가 확인한 요약만 보고 썼어요. 학교에서 실제로 있었던 일은 AI가 알지 못하므로 선생님이 직접 확인해 채워 주세요.
            </p>
          )}
        </div>
      )}

      {blankWarned && blank && (
        <p role="alert" className="m-0 rounded-xl bg-warn-bg px-4 py-3 text-sm font-medium text-warn-fg">
          아직 채우지 않은 빈칸이 있어요: <strong>{blank}</strong> · 이대로 보내려면 [그래도 보내기]를 눌러 주세요.
        </p>
      )}
      {error && (
        <p role="alert" className="m-0 rounded-xl bg-danger-bg px-4 py-3 text-sm font-medium text-danger-fg">
          {error}
        </p>
      )}

      <div className="flex flex-wrap gap-2.5">
        {open ? (
          <button
            type="button"
            onClick={send}
            disabled={busy || !body.trim()}
            className="inline-flex min-h-[50px] items-center gap-2 rounded-xl bg-deep-green px-[22px] text-base font-bold text-white disabled:opacity-50"
          >
            <Icon name="send" size={18} />
            {sending ? "보내는 중…" : blankWarned ? "그래도 보내기" : "답변 보내기"}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setOpen(true)}
            disabled={busy}
            className="inline-flex min-h-[50px] items-center gap-2 rounded-xl bg-deep-green px-[22px] text-base font-bold text-white disabled:opacity-50"
          >
            <Icon name="pencil" size={18} />
            답변 작성
          </button>
        )}
        <button
          type="button"
          onClick={() => getDraft()}
          disabled={busy}
          className="inline-flex min-h-[50px] items-center gap-2 rounded-xl border-[1.5px] border-[#9CCB84] bg-white px-[22px] text-base font-bold text-ok-fg disabled:opacity-50"
        >
          <Icon name="sparkles" size={18} />
          {drafting ? "초안 쓰는 중…" : fromDraft ? "AI 초안 다시 받기" : "AI 답변 초안"}
        </button>
        {open && !busy && (
          <button
            type="button"
            onClick={() => (body.trim() ? setAsking("clear") : clearComposer())}
            className="inline-flex min-h-[50px] items-center px-3 text-[15px] text-muted underline underline-offset-4"
          >
            취소
          </button>
        )}
      </div>
      {asking === "draft" && (
        <InlineConfirm
          message="작성 중인 내용을 AI 답변 초안으로 바꿀까요? 지금 쓴 내용은 지워져요."
          confirmLabel="초안으로 바꾸기"
          onConfirm={() => getDraft(true)}
          onCancel={() => setAsking(null)}
        />
      )}
      {asking === "clear" && (
        <InlineConfirm
          message="작성 중인 답변을 지울까요?"
          confirmLabel="지우기"
          onConfirm={clearComposer}
          onCancel={() => setAsking(null)}
        />
      )}
      {open && <p className="m-0 text-[13px] text-muted">보낸 답변은 학부모님 화면에 바로 표시되고, 보낸 뒤에는 고칠 수 없어요.</p>}
    </section>
  );
}

// 목록 카드의 작은 표시: 위험도 · 특이민원 후보 · 반복 문의
function RiskChips({ r }: { r: Risk }) {
  const lv = levelChip(r);
  return (
    <span className="flex flex-wrap gap-1.5">
      <span className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-bold ${lv.tone}`}>
        <Icon name="info" size={12} />
        {lv.text}
      </span>
      {specialLabels(r).length > 0 && (
        <span className="inline-flex items-center gap-1 rounded-md bg-[#EFEAFB] px-2 py-0.5 text-xs font-bold text-[#4B3A84]">
          <Icon name="info" size={12} />
          특이민원 후보
        </span>
      )}
      {r.repeatOf && (
        <span className="inline-flex items-center gap-1 rounded-md bg-warn-bg px-2 py-0.5 text-xs font-bold text-warn-fg">
          <Icon name="clock" size={12} />
          반복 문의{r.repeatCount >= 2 ? ` · ${r.repeatCount}번째` : ""}{r.repeatHasReply ? " · 이전 답변 있음" : ""}
        </span>
      )}
    </span>
  );
}

// 상세의 AI 분류 상자 (참고용). 학부모에게는 보이지 않고, 알림·자동 배정은 하지 않는다.
function RiskBox({ c, cases, mode }: { c: InboxCase; cases: InboxCase[]; mode: Mode }) {
  const r = c.risk;
  if (!r) {
    return (
      <p className="m-0 mx-5 mt-5 flex items-center gap-2 text-[13px] text-muted sm:mx-[30px]">
        <Icon name="clock" size={14} />
        AI 분류(위험도·반복 문의)를 준비하고 있어요. 잠시 후 다시 열어 보세요.
      </p>
    );
  }
  const prev = r.repeatOf ? cases.find((x) => x.id === r.repeatOf) : null;
  const signals = signalLabels(r);
  const specials = specialLabels(r);
  const legals = legalLabels(r);
  const autoTo = [r.level >= 2 && "민원대응팀", r.level >= 3 && "교장·교감 선생님"].filter(Boolean).join("·");
  return (
    <section
      aria-label="AI 분류 (참고용)"
      className={
        "mx-5 mt-5 flex flex-col gap-2 rounded-2xl border border-line bg-[#FAFCF8] px-5 py-4 sm:mx-[30px]"
      }
    >
      <span className="flex flex-wrap items-center justify-between gap-2">
        <strong className="flex items-center gap-2 text-sm text-body">
          <Icon name="info" size={16} />
          AI 분류 · 참고용 — Level {r.level} · {LEVEL_LABEL[r.level]}
          {repeatEscalated(r) && " · 반복 문의"}
        </strong>
        <span className="text-xs text-muted">
          학부모님께는 보이지 않아요 · {autoTo ? `${autoTo}에도 자동으로 보여요` : "담임 선생님만 봐요"}
        </span>
      </span>
      {r.reason && <p className="m-0 text-[15px] leading-[1.7]">{r.reason}</p>}
      {specials.length > 0 && (
        <p className="m-0 rounded-xl bg-[#F5F2FD] px-3.5 py-2.5 text-[13px] leading-[1.6] text-[#4B3A84]">
          <strong>특이민원 후보</strong> · {specials.join(", ")}
          <span className="text-muted"> (교육부 「학교민원 처리 매뉴얼」 유형 · 해당 여부는 학교가 판단해요. 필요하면 민원대응팀으로 이관할 수 있어요)</span>
        </p>
      )}
      {legals.length > 0 && (
        <p className="m-0 text-[13px] text-body">
          관리자 총괄 사유: {legals.join(", ")}
        </p>
      )}
      {signals.length > 0 && (
        <p className="m-0 text-[13px] text-body">
          감지된 표현: {signals.join(", ")} <span className="text-muted">(표현만으로 확정하지 않아요)</span>
        </p>
      )}
      {!r.aiDone && <p className="m-0 text-[13px] text-muted">AI 분류는 아직이에요. 표현 감지 결과만 있어요.</p>}
      {r.repeatOf && (
        <p className="m-0 rounded-xl bg-warn-bg px-3.5 py-2.5 text-[13px] leading-[1.6] text-warn-fg">
          <strong>같은 사안의 이전 문의가 있어요</strong>
          {prev ? ` — “${prev.summary?.topic ?? "이전 문의"}” (${formatCaseTime(prev.createdAt)})` : ""}
          {r.repeatHasReply ? " · 이전에 학교 답변을 보냈어요" : " · 이전 문의에는 아직 답변하지 않았어요"}
          {r.repeatNewFacts === true && " · 이번에는 새로운 내용이 있어요"}
          {r.repeatNewFacts === false && " · 새로운 내용은 없어 보여요"}
          {` · 같은 사안 ${r.repeatCount}번째 전달`}
          {repeatEscalated(r) &&
            (r.repeatCount >= 3
              ? " → 답변 뒤에도 같은 요구가 3회 이상이라 특이민원 후보로 표시했어요 (매뉴얼: 종결할 수 있는 민원)"
              : " → 답변 뒤 같은 요구라 민원대응팀이 함께 확인해요")}
        </p>
      )}
      {/* 이전 문의와 그때 보낸 답변을 바로 확인 (기획안 10-C "이전 상담 확인", 2026-11-29) — 내가 볼 수 있는 문의일 때만 */}
      {prev && (
        <details className="rounded-xl border border-[#F0DDB8] bg-white px-3.5 py-2.5 text-[13px]">
          <summary className={"cursor-pointer font-bold text-warn-fg" + (mode === "teacher" ? " max-[761px]:py-3" : "")}>이전 문의와 학교 답변 보기</summary>
          <div className="mt-2.5 flex flex-col gap-2 leading-[1.7] text-ink">
            {prev.summary && (
              <>
                <p className="m-0">
                  <strong className="text-body">있었던 일</strong> · {prev.summary.facts}
                </p>
                <p className="m-0">
                  <strong className="text-body">그때 원하신 것</strong> · {prev.summary.requests}
                </p>
              </>
            )}
            {prev.reply ? (
              <div className="rounded-lg bg-[#F6FAF2] px-3 py-2">
                <strong className="text-ok-fg">
                  보낸 답변 · {prev.reply.authorName} · {formatCaseTime(prev.reply.createdAt)}
                  {prev.status === "CLOSED" && " · 학부모님 확인함"}
                </strong>
                <p className="m-0 mt-1 whitespace-pre-wrap">{prev.reply.body}</p>
              </div>
            ) : (
              <p className="m-0 text-muted">이전 문의에는 아직 보낸 답변이 없어요.</p>
            )}
          </div>
        </details>
      )}
    </section>
  );
}

// 관련 학교 자료 (v2 C) — 학부모가 확인한 요약으로 학교 자료를 찾아 보여 준다. 참고용.
type RelatedDoc = { documentId: string; title: string; source: string; scope: string; isSample: boolean; excerpt: string };
function RelatedDocs({ caseId, mode }: { caseId: string; mode: Mode }) {
  const [docs, setDocs] = useState<RelatedDoc[] | null>(null);
  useEffect(() => {
    let alive = true;
    fetch(`/${mode}/cases/${caseId}/related`)
      .then((r) => (r.ok ? r.json() : { docs: [] }))
      .then((b: { docs?: RelatedDoc[] }) => alive && setDocs(b.docs ?? []))
      .catch(() => alive && setDocs([]));
    return () => {
      alive = false;
    };
  }, [caseId, mode]);

  if (docs === null) {
    return (
      <p className="m-0 mx-5 mt-4 flex items-center gap-2 text-[13px] text-muted sm:mx-[30px]">
        <Icon name="search" size={14} />
        관련 학교 자료를 찾고 있어요…
      </p>
    );
  }
  if (!docs.length) return null;
  return (
    <section aria-label="관련 학교 자료" className="mx-5 mt-4 flex flex-col gap-2 rounded-2xl border border-[#D6E5CF] bg-white px-5 py-4 sm:mx-[30px]">
      <span className="flex flex-wrap items-center justify-between gap-2">
        <strong className="flex items-center gap-2 text-sm text-ok-fg">
          <Icon name="book" size={16} />
          관련 학교 자료
        </strong>
        <span className="text-xs text-muted">요약과 비슷한 자료를 찾은 것이에요 · 참고용</span>
      </span>
      {docs.map((d) => (
        <div key={d.documentId} className="flex flex-col gap-1 rounded-xl bg-bg-soft px-4 py-3">
          <span className="flex flex-wrap items-center gap-2 text-[13px]">
            <strong className="text-ink">{d.title}</strong>
            {d.isSample && <span className="text-muted">(시연용 가상 자료)</span>}
            <a href={`/${mode}/documents/${d.documentId}`} className={
                "font-bold text-deep-green underline underline-offset-4" +
                (mode === "teacher" ? " max-[761px]:inline-flex max-[761px]:min-h-11 max-[761px]:items-center" : "")
              }
            >
              원문 보기
            </a>
          </span>
          <p className="m-0 line-clamp-3 text-[13px] leading-[1.6] whitespace-pre-wrap text-body">{d.excerpt}</p>
        </div>
      ))}
    </section>
  );
}

// 교직원끼리 남긴 공유 메모 (학부모에게는 보이지 않음 — DB RLS)
function ShareNotes({ c, fresh }: { c: InboxCase; fresh: ShareNote[] }) {
  return (
    <section aria-label="공유 메모" className="mx-5 mb-5 flex flex-col gap-2 rounded-2xl border border-[#DDD3F3] bg-[#F7F4FD] px-5 py-4 sm:mx-[30px]">
      <span className="flex items-center gap-2 text-sm font-bold text-[#4B3A84]">
        <Icon name="share" size={16} />
        공유 메모 · 교직원만 볼 수 있어요
      </span>
      {c.notes.map((n, i) => (
        <div key={i} className="flex flex-col gap-1 rounded-xl bg-white px-4 py-3">
          <span className="text-xs text-muted">
            {fresh.includes(n) && <b className="mr-1.5 rounded-md bg-[#4B3A84] px-1.5 py-0.5 text-white">새 메모</b>}
            {n.authorName} → {NOTE_TO[n.target] ?? "선생님"} · {formatCaseTime(n.createdAt)}
          </span>
          <p className="m-0 text-[15px] leading-[1.7] whitespace-pre-wrap">{n.note}</p>
        </div>
      ))}
    </section>
  );
}

// [관리자와 공유] 담임: 민원대응팀·교장교감 중 선택 / 민원대응팀: 교장·교감에게. 메모는 선택.
function SharePanel({ c, targets, asManager }: { c: InboxCase; targets: ShareTarget[]; asManager: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<ShareTarget>(targets[0]);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sharing, start] = useTransition();
  // [공유하기] → 화면 안에서 한 번 더 확인 (브라우저 확인 창은 앱 안 브라우저에서 막힐 수 있음)
  const [confirming, setConfirming] = useState(false);
  const chosen = targets.includes(target) ? target : targets[0];
  const who = SHARE_TARGETS[chosen].who;

  function share() {
    setConfirming(false);
    setError(null);
    start(async () => {
      const res = await escalateCase(c.id, chosen, note);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setOpen(false);
      setNote("");
      router.refresh();
    });
  }

  return (
    <section aria-label="관리자와 공유" className="flex flex-col gap-3 px-5 pb-[26px] sm:px-[30px]">
      {!open ? (
        <div>
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="inline-flex min-h-[50px] items-center gap-2 rounded-xl border-[1.5px] border-[#CFC2EE] bg-white px-[22px] text-base font-bold text-[#4B3A84]"
          >
            <Icon name="share" size={18} />
            {asManager ? "교장·교감 선생님께 공유" : "관리자와 공유"}
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-3 rounded-2xl border border-[#DDD3F3] bg-[#F7F4FD] px-5 py-4">
          {targets.length > 1 ? (
            <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
              <legend className="mb-2 text-[15px] font-bold text-[#4B3A84]">누구와 공유할까요?</legend>
              <div className="flex flex-wrap gap-2">
                {targets.map((t) => (
                  <label
                    key={t}
                    className={
                      "inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-white px-4 text-[15px] font-bold ring-1 " +
                      (chosen === t ? "text-[#4B3A84] ring-2 ring-[#8D78D6]" : "text-body ring-[#CFC2EE]")
                    }
                  >
                    <input
                      type="radio"
                      name={`share-${c.id}`}
                      checked={chosen === t}
                      onChange={() => setTarget(t)}
                      className="accent-[#4B3A84]"
                    />
                    {SHARE_TARGETS[t].label}
                  </label>
                ))}
              </div>
            </fieldset>
          ) : (
            <span className="text-[15px] font-bold text-[#4B3A84]">{SHARE_TARGETS[chosen].label} 공유해요</span>
          )}
          <label className="flex flex-col gap-1.5 text-sm font-bold text-body">
            메모 (선택) · 받는 선생님께 남길 말
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={1000}
              rows={3}
              placeholder={asManager ? "예) 같은 요구가 반복되고 있어 학교 차원의 답변이 필요해 보여요." : "예) 학부모님 요청이 강해 함께 봐 주시면 좋겠어요."}
              className="w-full resize-y rounded-xl border-[1.5px] border-[#D9CFF2] bg-white px-4 py-3 text-[15px] leading-[1.7] font-normal text-ink outline-[#8D78D6]"
            />
          </label>
          <p className="m-0 text-[13px] leading-[1.6] text-muted">
            메모는 이 문의를 보는 선생님들만 볼 수 있고, 학부모님께는 보이지 않아요.
            {!asManager && targets.length > 1 && " 답변하기 전이라면 남은 한 분과도 나중에 공유할 수 있어요."}
          </p>
          {error && (
            <p role="alert" className="m-0 rounded-xl bg-danger-bg px-4 py-3 text-sm font-medium text-danger-fg">
              {error}
            </p>
          )}
          {confirming ? (
            <InlineConfirm
              message={`이 문의를 ${who}과 공유할까요? ${who}도 이 요약과 답변${note.trim() ? ", 메모를" : "을"} 볼 수 있게 돼요. 학부모님께 답변은 ${c.transferredAt ? "민원대응팀이" : "계속 담임 선생님이"} 보내요.`}
              confirmLabel="네, 공유할게요"
              onConfirm={share}
              onCancel={() => setConfirming(false)}
            />
          ) : (
            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={() => setConfirming(true)}
                disabled={sharing}
                className="inline-flex min-h-[50px] items-center gap-2 rounded-xl bg-[#4B3A84] px-[22px] text-base font-bold text-white disabled:opacity-50"
              >
                <Icon name="share" size={18} />
                {sharing ? "공유하는 중…" : "공유하기"}
              </button>
              {!sharing && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    setError(null);
                  }}
                  className="inline-flex min-h-[50px] items-center px-3 text-[15px] text-muted underline underline-offset-4"
                >
                  취소
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

// [민원대응팀으로 이관] 담임만, 답변 전 (0012 transfer_case). 이관하면 답변은 민원대응팀이 보내고 담임은 보기만 한다.
// 교육부 「학교민원 처리 매뉴얼」: 특이민원은 교직원이 즉시 응대를 멈추고 기관 차원에서 대응.
function TransferPanel({ c }: { c: InboxCase }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [moving, start] = useTransition();

  function transfer() {
    setConfirming(false);
    setError(null);
    start(async () => {
      const res = await transferCase(c.id, note);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setOpen(false);
      setNote("");
      router.refresh();
    });
  }

  return (
    <section aria-label="민원대응팀으로 이관" className="flex flex-col gap-3 px-5 pb-[26px] sm:px-[30px]">
      {!open ? (
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="inline-flex min-h-[50px] items-center gap-2 rounded-xl border-[1.5px] border-[#CFC2EE] bg-white px-[22px] text-base font-bold text-[#4B3A84]"
          >
            <Icon name="send" size={18} />
            민원대응팀으로 이관
          </button>
          <span className="text-[13px] text-muted">답변을 민원대응팀이 맡아요. 선생님은 계속 내용을 볼 수 있어요.</span>
        </div>
      ) : (
        <div className="flex flex-col gap-3 rounded-2xl border border-[#DDD3F3] bg-[#F7F4FD] px-5 py-4">
          <span className="text-[15px] font-bold text-[#4B3A84]">민원대응팀으로 이관해요</span>
          <label className="flex flex-col gap-1.5 text-sm font-bold text-body">
            메모 (선택) · 민원대응팀께 남길 말
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={1000}
              rows={3}
              placeholder="예) 같은 요구로 세 번째 문의예요. 학교 차원에서 답변해 주세요."
              className="w-full resize-y rounded-xl border-[1.5px] border-[#D9CFF2] bg-white px-4 py-3 text-[15px] leading-[1.7] font-normal text-ink outline-[#8D78D6]"
            />
          </label>
          <p className="m-0 text-[13px] leading-[1.6] text-muted">
            이관하면 학부모님께 보내는 답변은 민원대응팀이 써요. 학부모님 화면에는 민원대응팀의 답변으로 보여요.
          </p>
          {error && (
            <p role="alert" className="m-0 rounded-xl bg-danger-bg px-4 py-3 text-sm font-medium text-danger-fg">
              {error}
            </p>
          )}
          {confirming ? (
            <InlineConfirm
              message="이 문의를 민원대응팀으로 이관할까요? 이관한 뒤에는 선생님이 답변을 보낼 수 없어요."
              confirmLabel="네, 이관할게요"
              onConfirm={transfer}
              onCancel={() => setConfirming(false)}
            />
          ) : (
            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={() => setConfirming(true)}
                disabled={moving}
                className="inline-flex min-h-[50px] items-center gap-2 rounded-xl bg-[#4B3A84] px-[22px] text-base font-bold text-white disabled:opacity-50"
              >
                <Icon name="send" size={18} />
                {moving ? "이관하는 중…" : "이관하기"}
              </button>
              {!moving && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    setError(null);
                  }}
                  className="inline-flex min-h-[50px] items-center px-3 text-[15px] text-muted underline underline-offset-4"
                >
                  취소
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

// 화면 안 확인 (브라우저 확인 창 window.confirm 대신 — 앱 안 브라우저에서 막히거나 바로 닫힐 수 있음)
function InlineConfirm({
  message,
  confirmLabel,
  onConfirm,
  onCancel,
}: {
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div role="alertdialog" aria-label="확인" className="flex flex-col gap-2.5 rounded-xl border border-[#E7D9A8] bg-warn-bg px-4 py-3">
      <p className="m-0 text-sm leading-[1.6] font-medium text-warn-fg">{message}</p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={onConfirm}
          className="inline-flex min-h-11 items-center rounded-xl bg-deep-green px-4 text-[15px] font-bold text-white"
        >
          {confirmLabel}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex min-h-11 items-center rounded-xl border border-line bg-white px-4 text-[15px] text-body"
        >
          취소
        </button>
      </div>
    </div>
  );
}

// [메모 남기기] 교장·교감 → 담임 / 민원대응팀, 민원대응팀 → 담임 / 교장·교감(공유된 문의).
// 교장·교감이 민원대응팀 앞으로 남기면 민원대응팀에도 이 문의를 공유한다.
function NotePanel({ c, targets }: { c: InboxCase; targets: NoteTarget[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<NoteTarget>("TEACHER");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, start] = useTransition();

  function save() {
    setError(null);
    start(async () => {
      const res = await addCaseNote(c.id, target, note);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setOpen(false);
      setNote("");
      router.refresh();
    });
  }

  return (
    <section aria-label="메모 남기기" className="flex flex-col gap-3 px-5 pb-[26px] sm:px-[30px]">
      {!open ? (
        <div>
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="inline-flex min-h-[50px] items-center gap-2 rounded-xl border-[1.5px] border-[#CFC2EE] bg-white px-[22px] text-base font-bold text-[#4B3A84]"
          >
            <Icon name="pencil" size={18} />
            메모 남기기
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-3 rounded-2xl border border-[#DDD3F3] bg-[#F7F4FD] px-5 py-4">
          <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
            <legend className="mb-2 text-[15px] font-bold text-[#4B3A84]">누구에게 남길까요?</legend>
            <div className="flex flex-wrap gap-2">
              {targets.map((t) => (
                <label
                  key={t}
                  className={
                    "inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-white px-4 text-[15px] font-bold ring-1 " +
                    (target === t ? "text-[#4B3A84] ring-2 ring-[#8D78D6]" : "text-body ring-[#CFC2EE]")
                  }
                >
                  <input
                    type="radio"
                    name={`note-${c.id}`}
                    checked={target === t}
                    onChange={() => setTarget(t)}
                    className="accent-[#4B3A84]"
                  />
                  {NOTE_TO[t]}{t === "MANAGER" ? "에" : "께"}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="flex flex-col gap-1.5 text-sm font-bold text-body">
            메모
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={1000}
              rows={3}
              placeholder="예) 학부모님과 통화하기 전에 지도 기록을 함께 확인해 주세요."
              className="w-full resize-y rounded-xl border-[1.5px] border-[#D9CFF2] bg-white px-4 py-3 text-[15px] leading-[1.7] font-normal text-ink outline-[#8D78D6]"
            />
          </label>
          <p className="m-0 text-[13px] leading-[1.6] text-muted">
            메모는 이 문의를 보는 선생님들만 볼 수 있고, 학부모님께는 보이지 않아요.
            {target === "MANAGER" && !c.sharedManagerAt && " 아직 민원대응팀과 공유되지 않은 문의라, 메모와 함께 민원대응팀에도 공유돼요."}
          </p>
          {error && (
            <p role="alert" className="m-0 rounded-xl bg-danger-bg px-4 py-3 text-sm font-medium text-danger-fg">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={save}
              disabled={saving || !note.trim()}
              className="inline-flex min-h-[50px] items-center gap-2 rounded-xl bg-[#4B3A84] px-[22px] text-base font-bold text-white disabled:opacity-50"
            >
              <Icon name="send" size={18} />
              {saving ? "남기는 중…" : "메모 남기기"}
            </button>
            {!saving && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setError(null);
                }}
                className="inline-flex min-h-[50px] items-center px-3 text-[15px] text-muted underline underline-offset-4"
              >
                취소
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function Box({
  icon,
  label,
  labelClass,
  text,
  full,
  tone,
  large,
}: {
  icon: IconName;
  label: string;
  labelClass: string;
  text: string;
  full?: boolean;
  tone?: "soft" | "dashed";
  large?: boolean;
}) {
  const toneClass =
    tone === "soft" ? "bg-[#F6FAF2]" : tone === "dashed" ? "border border-dashed border-[#CFE3C4]" : "border border-[#E8EFE4]";
  return (
    <div className={`flex flex-col gap-2 rounded-2xl px-5 py-[18px] ${toneClass} ${full ? "col-span-full" : ""}`}>
      <span className={`flex items-center gap-2 text-sm font-bold ${labelClass}`}>
        <Icon name={icon} size={16} />
        {label}
      </span>
      <p className={`m-0 leading-[1.7] whitespace-pre-wrap ${large ? "text-base" : "text-[15px]"}`}>{text || "—"}</p>
    </div>
  );
}
