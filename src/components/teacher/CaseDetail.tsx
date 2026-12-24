"use client";

// 문의 상세 (2026-12-24 줄임): 요약 → 메모 → 답변 → 공유·이관 → 접힌 참고 칸(AI 분류·AI 안내 내용·관련 학교 자료).
// 업무함과 지난 문의함(CaseInbox)이 함께 쓴다.
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition, type ReactNode } from "react";
import { Icon, type IconName } from "@/components/brand/icons";
import type { InboxCase } from "@/app/teacher/data";
import { addCaseNote, addReply, escalateCase, generateReplyDraft, sendReply, transferCase } from "@/app/teacher/actions";
import {
  BLANK_PATTERN,
  EXTRA_REPLY_MAX,
  REPLY_MAX,
  SHARE_TARGETS,
  canAddReply,
  canReply,
  canTransfer,
  canWriteReply,
  formatCaseTime,
  newNotesOf,
  noteTargets,
  shareableTargets,
  NOTE_TO,
  type NoteTarget,
  type ShareNote,
  type ShareTarget,
} from "@/lib/cases";
import { LEVEL_LABEL, legalLabels, repeatEscalated, signalLabels, specialLabels, type Risk } from "@/lib/risk";

export type Mode = "teacher" | "admin";

export function CaseDetail({ c, cases, mode, viewerRole }: { c: InboxCase; cases: InboxCase[]; mode: Mode; viewerRole: string }) {
  const s = c.summary;
  const role = mode === "teacher" ? "TEACHER" : viewerRole;
  // 열면 바로 "읽음"이 되므로, 열기 전 시각을 기억해 두고 이 화면을 보는 동안은 새 메모를 계속 표시한다
  const [seenUntil] = useState(c.myLastViewedAt);
  const fresh = newNotesOf(c.notes, seenUntil, role);
  const notesRef = useRef<HTMLDivElement>(null);
  const targets = shareableTargets(c, role);
  const [showShare, setShowShare] = useState(false);
  // 메모를 주고받는 칸: 받은 메모가 있으면 그 아래에 [답장하기], 없으면 아래 버튼 줄에 [메모 남기기]
  const noteTo = noteTargets(c, role);
  const notePanel = noteTo.length > 0 && <NotePanel c={c} targets={noteTo} viewerRole={role} />;
  const transferable = mode === "teacher" && canTransfer(c, "TEACHER");
  const shared = [c.sharedManagerAt && !c.transferredAt && "민원대응팀", c.sharedAdminAt && "교장·교감"].filter(Boolean).join(" · ");
  const shareLabel = [c.transferredAt && "민원대응팀으로 이관됨", shared && `${shared}과 공유됨`].filter(Boolean).join(" · ");

  return (
    <article aria-label="문의 상세" className="w-full min-w-0 overflow-hidden rounded-3xl border border-line bg-white">
      <div className="flex flex-col gap-2 border-b border-[#EEF4EA] px-5 py-5 sm:px-[30px] sm:py-6">
        <h2 className="m-0 text-2xl font-black tracking-[-0.5px] sm:text-[26px]">{s?.topic ?? "상담 요청"}</h2>
        <span className="text-[15px] text-[#4D6157]">
          {c.classLabel ? `${c.classLabel} ` : ""}
          {c.studentName} 학부모 · 접수 {formatCaseTime(c.createdAt)}
        </span>
        {(shareLabel || fresh.length > 0) && (
          <div className="mt-1 flex flex-wrap items-center gap-2 text-[13px] font-bold">
            {shareLabel && (
              <button
                type="button"
                aria-expanded={showShare}
                onClick={() => setShowShare(!showShare)}
                className={
                  `inline-flex min-h-8 items-center gap-1.5 rounded-lg px-2.5 text-left max-[761px]:min-h-11 ${FOCUS} ` +
                  (c.transferredAt ? "bg-[#4B3A84] text-white" : "bg-[#EFEAFB] text-[#4B3A84]")
                }
              >
                <Icon name={c.transferredAt ? "send" : "share"} size={15} />
                {shareLabel}
                <Chevron open={showShare} />
              </button>
            )}
            {fresh.length > 0 && (
              <button
                type="button"
                onClick={() => notesRef.current?.scrollIntoView({ behavior: "smooth", block: "center" })}
                className={`inline-flex min-h-8 items-center gap-1.5 rounded-lg border-[1.5px] border-[#4B3A84] bg-white px-2.5 text-[#4B3A84] max-[761px]:min-h-11 ${FOCUS}`}
              >
                <Icon name="message" size={15} />새 메모 {fresh.length}건 보기
              </button>
            )}
          </div>
        )}
        {/* 언제, 어떻게 공유됐는지는 눌렀을 때만 */}
        {showShare && (
          <ul className="m-0 flex list-none flex-col gap-1 rounded-xl bg-[#F7F4FD] px-4 py-3 text-[13px] text-body">
            {(
              [
                ["MANAGER", c.sharedManagerAt],
                ["ADMIN", c.sharedAdminAt],
              ] as [ShareTarget, string | null][]
            ).map(
              ([t, at]) =>
                at && (
                  <li key={t}>
                    {SHARE_TARGETS[t].who}과 공유 · {formatCaseTime(at)}
                    {/* Level 2·3 은 민원대응팀에(0012), Level 3 은 교장·교감에게도(0013) 분류 직후 자동으로 보인다 */}
                    {(c.risk?.level ?? 1) >= (t === "ADMIN" ? 3 : 2) && ` · Level ${c.risk?.level} 자동 공유`}
                  </li>
                ),
            )}
            {c.transferredAt && <li>민원대응팀으로 이관 · {formatCaseTime(c.transferredAt)}</li>}
          </ul>
        )}
      </div>

      <div className="flex flex-col gap-5 px-5 py-5 sm:px-[30px] sm:py-6">
        {s ? (
          <dl className="m-0 flex flex-col divide-y divide-[#E8EFE4] rounded-2xl border border-line px-5">
            <Row icon="fileText" label="있었던 일" tone="text-ok-fg" text={s.facts} />
            <Row icon="heart" label="우려하는 부분" tone="text-[#4B3A84]" text={s.interpretation} />
            <Row icon="chat" label="요청사항" tone="text-warn-fg" text={s.requests} />
            <Row icon="search" label="확인되지 않은 부분" tone="text-body" text={s.unknowns} />
          </dl>
        ) : (
          <p className="m-0 text-body">요약을 불러오지 못했어요.</p>
        )}

        {c.notes.length > 0 && (
          <div ref={notesRef}>
            <ShareNotes c={c} fresh={fresh}>
              {notePanel}
            </ShareNotes>
          </div>
        )}

        {c.reply ? (
          <SentReply c={c} canAdd={canAddReply(c, role)} />
        ) : canWriteReply(c, role) ? (
          <>
            {mode === "admin" && (
              <p className="m-0 flex items-center gap-2 rounded-2xl bg-[#F5F2FD] px-5 py-3 text-[15px] text-[#4B3A84]">
                <Icon name="send" size={18} />
                담임 선생님이 이관한 문의예요. 답변은 민원대응팀이 보내요.
              </p>
            )}
            <ReplyComposer c={c} mode={mode} />
          </>
        ) : canReply(c.status) ? (
          <p className="m-0 flex items-center gap-2 rounded-2xl bg-bg-soft px-5 py-3.5 text-[15px] text-body">
            <Icon name="clock" size={18} />
            {c.transferredAt
              ? mode === "teacher"
                ? "민원대응팀으로 이관했어요. 답변은 민원대응팀이 보내요."
                : "민원대응팀이 답변을 준비하고 있어요."
              : "담임 선생님이 답변을 준비하고 있어요."}
          </p>
        ) : null}

        {/* 담임 본인을 문제 삼는 아동학대·폭력·성폭력 주장 (0011). 0013 부터 Level 3 이라 교장·교감에게 자동 공유됨 (예외 없음, 사용자 결정 2026-12-02) */}
        {mode === "teacher" && c.risk?.teacherClaim && !c.reply && (
          <p className="m-0 flex items-start gap-2 rounded-2xl border border-[#D9D0F2] bg-[#F5F2FD] px-4 py-3 text-sm leading-[1.6] text-[#4B3A84]">
            <Icon name="share" size={16} />
            {c.sharedAdminAt
              ? "담임 선생님 본인을 문제 삼는 주장이 담긴 문의예요. 교장·교감 선생님께도 자동으로 보여, 학교가 함께 대응할 수 있어요(교원지위법상 교육감 의견 제출 등)."
              : "교장·교감 선생님과 공유하면 학교가 함께 대응할 수 있어요(교원지위법상 교육감 의견 제출 등)."}
          </p>
        )}

        {/* 닫혀 있으면 버튼만 한 줄에, 누르면 그 칸만 아래로 펼쳐진다 */}
        {(targets.length > 0 || transferable || (c.notes.length === 0 && notePanel)) && (
          <div className="flex flex-wrap gap-2.5">
            {targets.length > 0 && <SharePanel c={c} targets={targets} asManager={mode === "admin"} />}
            {transferable && <TransferPanel c={c} />}
            {c.notes.length === 0 && notePanel}
          </div>
        )}

        {/* 참고 내용은 접어 두고 필요할 때만 펼친다 */}
        <div className="flex flex-col divide-y divide-[#E8EFE4] rounded-2xl border border-line bg-[#FAFCF8]">
          <Fold icon="info" title="AI 분류" brief={riskBrief(c.risk)}>
            <RiskBox c={c} cases={cases} />
          </Fold>
          {s?.guidance && (
            <Fold icon="chat" title="AI 안내 내용" brief="상담 중 AI가 학부모님께 안내한 것">
              <p className="m-0 text-[15px] leading-[1.7] whitespace-pre-wrap">{s.guidance}</p>
            </Fold>
          )}
          <Fold icon="book" title="관련 학교 자료" brief="비슷한 규정·안내 찾아보기">
            <RelatedDocs caseId={c.id} mode={mode} />
          </Fold>
        </div>
      </div>

      <div className="flex items-center gap-2 border-t border-[#EEF4EA] bg-[#FAFCF8] px-5 py-3.5 text-xs text-muted sm:px-[30px]">
        <Icon name="lock" size={14} />
        학부모가 확인한 요약만 표시됩니다 · 대화 원문은 볼 수 없어요 · 열람 기록이 남아요
      </div>
    </article>
  );
}

const FOCUS = "outline-offset-2 outline-[#3F8A2E] focus-visible:outline-3";
// 답변 다음으로 하는 일(공유·이관·메모)의 버튼
const SUB_BUTTON = `inline-flex min-h-11 items-center gap-2 rounded-xl border-[1.5px] border-[#CFC2EE] bg-white px-4 text-[15px] font-bold text-[#4B3A84] ${FOCUS}`;

function Chevron({ open }: { open: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={"flex-none " + (open ? "rotate-180" : "")}>
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

// 요약 한 줄 (넓은 화면: 왼쪽 이름, 오른쪽 내용)
function Row({ icon, label, tone, text }: { icon: IconName; label: string; tone: string; text: string }) {
  if (!text?.trim()) return null;
  return (
    <div className="grid gap-1 py-3.5 sm:grid-cols-[150px_minmax(0,1fr)] sm:gap-3">
      <dt className={`flex items-start gap-2 text-sm leading-[1.7] font-bold ${tone}`}>
        <span className="flex pt-1">
          <Icon name={icon} size={16} />
        </span>
        {label}
      </dt>
      <dd className="m-0 text-base leading-[1.7] whitespace-pre-wrap">{text}</dd>
    </div>
  );
}

// 접어 두는 칸. 처음 펼칠 때 내용을 만든다 (관련 자료 검색은 펼쳤을 때만 한다)
function Fold({ icon, title, brief, children }: { icon: IconName; title: string; brief: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [used, setUsed] = useState(false);
  return (
    <section aria-label={title}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
          setUsed(true);
        }}
        className={`flex min-h-12 w-full items-center gap-2 rounded-2xl px-4 py-2 text-left text-sm sm:px-5 ${FOCUS}`}
      >
        <span className="flex flex-none text-body">
          <Icon name={icon} size={16} />
        </span>
        <strong className="flex-none text-body">{title}</strong>
        <span className="min-w-0 flex-1 text-[13px] text-muted">{brief}</span>
        <Chevron open={open} />
      </button>
      {used && (
        <div hidden={!open} className="px-4 pb-4 sm:px-5">
          {children}
        </div>
      )}
    </section>
  );
}

// 접힌 AI 분류 칸에 보이는 한 줄
function riskBrief(r: Risk | null) {
  if (!r) return "준비하고 있어요";
  return [
    `Level ${r.level} · ${LEVEL_LABEL[r.level] ?? ""}`,
    specialLabels(r).length > 0 && "특이민원 후보",
    r.repeatOf && (r.repeatCount >= 2 ? `반복 ${r.repeatCount}번째` : "반복 문의"),
    r.repeatOf && r.repeatHasReply && "이전 답변 있음",
  ]
    .filter(Boolean)
    .join(" · ");
}

// 보낸 답변 + 추가 답변. 보낸 답변은 고치지 않고 아래에 덧붙인다 (0019)
function SentReply({ c, canAdd }: { c: InboxCase; canAdd: boolean }) {
  return (
    <section aria-label="보낸 답변" className="flex flex-col gap-3 rounded-2xl border border-[#CFE3C4] bg-[#F6FAF2] px-5 py-[18px]">
      {c.replies.map((r, i) => (
        <div key={r.createdAt + i} className={"flex flex-col gap-2 " + (i ? "border-t border-[#DCE9D4] pt-3" : "")}>
          <span className="flex flex-wrap items-center justify-between gap-2">
            <strong className="flex items-center gap-2 text-[15px] text-ok-fg">
              <Icon name="send" size={18} />
              {i ? "추가 답변" : "보낸 답변"} · {r.authorName}
            </strong>
            <span className="text-xs text-muted">{formatCaseTime(r.createdAt)}</span>
          </span>
          <p className="m-0 text-[15px] leading-[1.8] whitespace-pre-wrap">{r.body}</p>
        </div>
      ))}
      <span className={"flex items-center gap-1.5 text-sm font-bold " + (c.status === "CLOSED" ? "text-ok-fg" : "text-muted")}>
        <Icon name={c.status === "CLOSED" ? "circleCheck" : "clock"} size={16} />
        {c.status === "CLOSED" ? "학부모님이 ‘답변 잘 받았어요’를 눌렀어요" : "학부모님이 아직 답변을 확인하지 않았어요"}
      </span>
      {/* key: 하나 보내면 입력칸을 비우고 닫는다 */}
      {canAdd && <ExtraReply key={c.replies.length} c={c} />}
    </section>
  );
}

// [추가 답변 보내기] 첫 답변을 맡은 쪽만, 학부모가 확인하기 전까지, 2번까지
function ExtraReply({ c }: { c: InboxCase }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, start] = useTransition();
  const left = EXTRA_REPLY_MAX + 1 - c.replies.length;

  function send() {
    setError(null);
    start(async () => {
      const res = await addReply(c.id, body);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      router.refresh();
    });
  }

  if (!open) {
    return (
      <div>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={`inline-flex min-h-11 items-center gap-2 rounded-xl border-[1.5px] border-[#9CCB84] bg-white px-4 text-[15px] font-bold text-ok-fg ${FOCUS}`}
        >
          <Icon name="pencil" size={18} />
          추가 답변 보내기
        </button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2.5 border-t border-[#DCE9D4] pt-3">
      <label className="flex flex-col gap-1.5 text-sm font-bold text-ok-fg">
        추가 답변
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          maxLength={REPLY_MAX}
          rows={5}
          disabled={sending}
          placeholder="예) 앞서 드린 답변에서 날짜를 바로잡습니다. 상담 주간은 12월 8일부터예요."
          className="w-full resize-y rounded-xl border-[1.5px] border-[#D6E5CF] bg-white px-4 py-3 text-[15px] leading-[1.8] font-normal text-ink outline-leaf"
        />
      </label>
      <p className="m-0 text-[13px] leading-[1.6] text-muted">
        먼저 보낸 답변은 그대로 두고 아래에 덧붙여요. {left === 1 ? "이번이 마지막 추가 답변이에요" : `${left}번까지 보낼 수 있어요`}. 보낸 뒤에는 고칠 수 없어요.
      </p>
      {error && (
        <p role="alert" className="m-0 rounded-xl bg-danger-bg px-4 py-3 text-sm font-medium text-danger-fg">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2.5">
        <button
          type="button"
          onClick={send}
          disabled={sending || !body.trim()}
          className={`inline-flex min-h-[50px] items-center gap-2 rounded-xl bg-deep-green px-[22px] text-base font-bold text-white disabled:opacity-50 ${FOCUS}`}
        >
          <Icon name="send" size={18} />
          {sending ? "보내는 중…" : "보내기"}
        </button>
        {!sending && (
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
  );
}

// 답변 작성 + AI 답변 초안
function ReplyComposer({ c, mode }: { c: InboxCase; mode: Mode }) {
  const fieldId = useId();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState("");
  const [fromDraft, setFromDraft] = useState(false);
  // 초안을 쓸 때 AI 가 본 학교 자료와 이전 답변 (선생님이 원문을 확인할 수 있게)
  const [basis, setBasis] = useState<{ docs: { id: string; title: string }[]; usedPrevious: boolean }>({ docs: [], usedPrevious: false });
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
      setBasis({ docs: res.docs, usedPrevious: res.usedPrevious });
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
    <section aria-label="답변 작성" className="flex flex-col gap-3">
      {open && (
        <div className="flex flex-col gap-2.5 rounded-2xl border border-[#CFE3C4] bg-bg-soft px-5 py-[18px]">
          <span className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor={fieldId} className="flex items-center gap-2 text-[15px] font-bold text-ok-fg">
              <Icon name={fromDraft ? "sparkles" : "pencil"} size={18} />
              {fromDraft ? "AI 답변 초안 · 고쳐서 보내 주세요" : "답변 작성"}
            </label>
            <span className="text-xs text-muted">
              {fromDraft ? "그대로 보내지지 않아요 · [대괄호] 부분은 선생님이 채워 주세요" : `${body.length} / ${REPLY_MAX}자`}
            </span>
          </span>
          <textarea
            id={fieldId}
            value={body}
            onChange={(e) => {
              setBody(e.target.value);
              setBlankWarned(false);
            }}
            maxLength={REPLY_MAX}
            rows={fromDraft ? 18 : 11}
            disabled={drafting || sending}
            placeholder={drafting ? "AI가 요약과 학교 자료를 보고 초안을 쓰고 있어요…" : "학부모님께 보낼 답변을 써 주세요."}
            className="min-h-[220px] w-full resize-y rounded-xl border-[1.5px] border-[#D6E5CF] bg-white px-4 py-3 text-[15px] leading-[1.8] text-ink outline-leaf disabled:bg-[#F6F9F3]"
          />
          {fromDraft && (
            <div className="flex flex-col gap-1 text-[13px] leading-[1.6] text-muted">
              <p className="m-0">
                AI가 본 것: 학부모가 확인한 요약{basis.usedPrevious && " · 이전 문의에 보낸 답변"}
                {basis.docs.length > 0 && " · 학교 자료"}
              </p>
              {basis.docs.length > 0 && (
                <ul className="m-0 flex list-none flex-wrap gap-x-4 p-0">
                  {basis.docs.map((d) => (
                    <li key={d.id}>
                      <a
                        href={`/${mode}/documents/${d.id}`}
                        target="_blank"
                        rel="noreferrer"
                        className="font-bold text-deep-green underline underline-offset-4 max-[761px]:inline-flex max-[761px]:min-h-11 max-[761px]:items-center"
                      >
                        {d.title}
                        <span className="sr-only"> (새 창)</span>
                      </a>
                    </li>
                  ))}
                </ul>
              )}
              <p className="m-0">학교에서 실제로 있었던 일은 AI가 알지 못하므로 선생님이 직접 확인해 채워 주세요.</p>
            </div>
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
      {open && <p className="m-0 text-[13px] text-muted">보낸 답변은 학부모님 화면에 바로 표시되고, 보낸 뒤에는 고칠 수 없어요. 빠뜨린 내용은 추가 답변으로 덧붙일 수 있어요.</p>}
    </section>
  );
}

// 상세의 AI 분류 상자 (참고용). 학부모에게는 보이지 않고, 알림·자동 배정은 하지 않는다.
function RiskBox({ c, cases }: { c: InboxCase; cases: InboxCase[] }) {
  const r = c.risk;
  if (!r) {
    return (
      <p className="m-0 text-[13px] text-muted">
        AI 분류(위험도·반복 문의)를 준비하고 있어요. 잠시 후 다시 열어 보세요.
      </p>
    );
  }
  const prev = r.repeatOf ? cases.find((x) => x.id === r.repeatOf) : null;
  const signals = signalLabels(r);
  const specials = specialLabels(r);
  const legals = legalLabels(r);
  return (
    <div className="flex flex-col gap-2">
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
          <summary className="cursor-pointer font-bold text-warn-fg max-[761px]:py-3.5">이전 문의와 학교 답변 보기</summary>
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
            {prev.replies.length > 0 ? (
              prev.replies.map((r, i) => (
                <div key={r.createdAt + i} className="rounded-lg bg-[#F6FAF2] px-3 py-2">
                  <strong className="text-ok-fg">
                    {i ? "추가 답변" : "보낸 답변"} · {r.authorName} · {formatCaseTime(r.createdAt)}
                    {i === prev.replies.length - 1 && prev.status === "CLOSED" && " · 학부모님 확인함"}
                  </strong>
                  <p className="m-0 mt-1 whitespace-pre-wrap">{r.body}</p>
                </div>
              ))
            ) : (
              <p className="m-0 text-muted">이전 문의에는 아직 보낸 답변이 없어요.</p>
            )}
          </div>
        </details>
      )}
      <p className="m-0 text-xs text-muted">AI가 분류한 참고용이에요. 학부모님께는 보이지 않아요.</p>
    </div>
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
      <p className="m-0 flex items-center gap-2 text-[13px] text-muted">
        <Icon name="search" size={14} />
        관련 학교 자료를 찾고 있어요…
      </p>
    );
  }
  if (!docs.length) return <p className="m-0 text-[13px] text-muted">이 문의와 비슷한 학교 자료가 없어요.</p>;
  return (
    <div className="flex flex-col gap-2">
      {docs.map((d) => (
        <div key={d.documentId} className="flex flex-col gap-1 rounded-xl bg-white px-4 py-3">
          <span className="flex flex-wrap items-center gap-2 text-[13px]">
            <strong className="text-ink">{d.title}</strong>
            {d.isSample && <span className="text-muted">(시연용 가상 자료)</span>}
            <a href={`/${mode}/documents/${d.documentId}`} className="font-bold text-deep-green underline underline-offset-4 max-[761px]:inline-flex max-[761px]:min-h-11 max-[761px]:items-center">
              원문 보기
            </a>
          </span>
          <p className="m-0 line-clamp-3 text-[13px] leading-[1.6] whitespace-pre-wrap text-body">{d.excerpt}</p>
        </div>
      ))}
      <p className="m-0 text-xs text-muted">요약과 비슷한 자료를 찾은 참고용이에요.</p>
    </div>
  );
}

// 교직원끼리 남긴 공유 메모 (학부모에게는 보이지 않음 — DB RLS)
function ShareNotes({ c, fresh, children }: { c: InboxCase; fresh: ShareNote[]; children: ReactNode }) {
  return (
    <section aria-label="공유 메모" className="flex flex-col gap-2 rounded-2xl border border-[#DDD3F3] bg-[#F7F4FD] px-5 py-4">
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
      {children}
    </section>
  );
}

// [관리자와 공유] 담임: 민원대응팀·교장교감 중 선택 / 민원대응팀: 교장·교감에게. 메모는 선택.
function SharePanel({ c, targets, asManager }: { c: InboxCase; targets: ShareTarget[]; asManager: boolean }) {
  const fieldId = useId();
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
    <section aria-label="관리자와 공유" className={open ? "basis-full" : ""}>
      {!open ? (
        <div>
          <button
            type="button"
            onClick={() => setOpen(true)}
            className={SUB_BUTTON}
          >
            <Icon name="share" size={18} />
            {asManager ? "교장·교감 선생님께 공유" : "관리자와 공유"}
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-3 rounded-2xl border border-[#DDD3F3] bg-[#F7F4FD] px-5 py-4 max-[761px]:px-4">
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
                      name={fieldId}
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
    <section aria-label="민원대응팀으로 이관" className={open ? "basis-full" : ""}>
      {!open ? (
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => setOpen(true)}
            className={SUB_BUTTON}
          >
            <Icon name="send" size={18} />
            민원대응팀으로 이관
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-3 rounded-2xl border border-[#DDD3F3] bg-[#F7F4FD] px-5 py-4 max-[761px]:px-4">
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
            이관하면 답변은 민원대응팀이 써요. 선생님은 계속 내용을 볼 수 있고, 학부모님 화면에는 민원대응팀의 답변으로 보여요.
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

// [메모 남기기]·[답장하기] 교장·교감 → 담임/민원대응팀, 민원대응팀 → 담임/교장·교감, 담임 → 민원대응팀/교장·교감 (0018).
// 교장·교감이 민원대응팀 앞으로 남기면 민원대응팀에도 이 문의를 공유한다. 나머지는 이미 공유된 상대에게만.
function NotePanel({ c, targets, viewerRole }: { c: InboxCase; targets: NoteTarget[]; viewerRole: string }) {
  const fieldId = useId();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  // 나에게 온 마지막 메모가 있으면 보낸 사람에게 답장하는 것으로 시작한다 (보내기 전에 바꿀 수 있다)
  const received = c.notes.findLast((n) => n.target === viewerRole);
  const sender = received && targets.find((t) => received.authorName.includes(NOTE_TO[t]));
  const label = received ? "답장하기" : "메모 남기기";
  const [picked, setTarget] = useState<NoteTarget | null>(null);
  const target = picked && targets.includes(picked) ? picked : (sender ?? targets[0]);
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
      setTarget(null);
      router.refresh();
    });
  }

  return (
    <section aria-label="메모 남기기" className={open ? "basis-full" : ""}>
      {!open ? (
        <div>
          <button
            type="button"
            onClick={() => setOpen(true)}
            className={SUB_BUTTON}
          >
            <Icon name="pencil" size={18} />
            {label}
          </button>
        </div>
      ) : (
        <div
          // 공유 메모 상자 안에서는 상자를 겹치지 않고 줄 하나로 나눈다
          className={
            "flex flex-col gap-3 " +
            (c.notes.length > 0 ? "mt-1 border-t border-[#DDD3F3] pt-4" : "rounded-2xl border border-[#DDD3F3] bg-[#F7F4FD] px-5 py-4 max-[761px]:px-4")
          }
        >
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
                    name={fieldId}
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
              placeholder={viewerRole === "TEACHER" ? "예) 확인했어요. 내일 오전에 통화한 뒤 결과를 알려 드릴게요." : "예) 학부모님과 통화하기 전에 지도 기록을 함께 확인해 주세요."}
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
              {saving ? "보내는 중…" : "메모 보내기"}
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
