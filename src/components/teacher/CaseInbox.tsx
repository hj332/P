"use client";

import { useRouter } from "next/navigation";
import { Fragment, useEffect, useRef, useState } from "react";
import { Icon } from "@/components/brand/icons";
import type { InboxCase } from "@/app/teacher/data";
import { canWriteReply, caseStatusOf, formatCaseTime, newNotesOf } from "@/lib/cases";
import { levelChip } from "@/lib/risk";
import { CaseDetail, type Mode } from "./CaseDetail";

// 업무함 (design/ondam-update, 2026-12-24): 숫자 버튼 4개 + 단순한 목록 + 상세.
// 담임(mode="teacher")과 민원대응팀·교장교감(mode="admin")이 함께 쓴다.
// 지난 문의함(archive)은 숫자 버튼 없이 같은 카드와 상세를 쓴다.

type Filter = "all" | "new" | "waiting" | "done";

// 필터 이름과 기준 (미확인 → 답변 대기 → 답변 완료)
// 공유받은 사람(교장·교감, 민원대응팀)의 "미확인/답변 대기"는 Case 상태가 아니라 내가 열었는지(myViewedAt)로 정한다.
// (둘 다에게 공유됐을 때 한 사람이 열었다고 다른 사람 화면까지 "답변 대기"가 되지 않게)
const FILTERS: Record<Mode, { key: Filter; label: string; match: (c: InboxCase) => boolean }[]> = {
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
function statusFor(c: InboxCase, mode: Mode, mustReply = false) {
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

const ORDER: Filter[] = ["new", "waiting", "done", "all"];
const EMPTY: Record<Filter, string> = {
  new: "새로 들어온 문의가 없어요",
  waiting: "답변을 기다리는 문의가 없어요",
  done: "답변을 보낸 문의가 아직 없어요",
  all: "아직 들어온 문의가 없어요",
};

const isUrgent = (c: InboxCase) => (c.risk?.level ?? 0) >= 3;
const FOCUS = "outline-offset-2 outline-[#3F8A2E] focus-visible:outline-3";

export function CaseInbox({
  cases,
  others,
  mode = "teacher",
  viewerRole = "TEACHER",
  archive = false,
}: {
  cases: InboxCase[];
  // 이 목록에는 없지만 반복 문의의 "이전 문의" 제목을 찾을 때 쓸 지난 문의
  others: InboxCase[];
  mode?: Mode;
  viewerRole?: string;
  archive?: boolean; // 지난 문의함: 답변을 보낸 지 2일이 지난 문의
}) {
  const tabs = ORDER.map((k) => FILTERS[mode].find((f) => f.key === k)!);
  const tabOf = (key: Filter) => tabs.find((t) => t.key === key)!;
  // 민원대응팀이 이관받아 직접 답변해야 하는 문의
  const mustReply = (c: InboxCase) => mode === "admin" && canWriteReply(c, viewerRole);
  const newNotes = (c: InboxCase) => newNotesOf(c.notes, c.myLastViewedAt, viewerRole).length;

  // 처음 선택: 직접 답변할 문의가 있는 칸 → 미확인 → 답변 대기 → 전체 중 문의가 있는 첫 칸
  const [tab, setTab] = useState<Filter>(() => {
    if (archive) return "all";
    const first = (list: InboxCase[]) => (["new", "waiting"] as Filter[]).find((k) => list.some(tabOf(k).match));
    return first(cases.filter(mustReply)) ?? first(cases) ?? "all";
  });
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // 이 칸에서 연 문의. 상태가 바뀌어 이 칸에 해당하지 않게 되어도 다른 칸을 누를 때까지 그 자리에 둔다.
  const [kept, setKept] = useState<string[]>([]);
  const listRef = useRef<HTMLElement>(null);
  const detailRef = useRef<HTMLDivElement>(null);

  const cur = tabOf(tab);
  const count = cases.filter(cur.match).length;
  const timeOf = (c: InboxCase) => (mode === "admin" && c.escalatedAt ? c.escalatedAt : c.createdAt);
  const q = query.trim();
  const visible = cases
    .filter((c) => cur.match(c) || kept.includes(c.id))
    .filter((c) => !q || c.studentName.includes(q) || (c.summary?.topic ?? "").includes(q))
    .sort((a, b) => (archive ? 0 : Number(isUrgent(b)) - Number(isUrgent(a))) || Date.parse(timeOf(b)) - Date.parse(timeOf(a)));
  // 직접 답변할 문의를 맨 위에 따로 모은다 (민원대응팀)
  const mine = visible.filter(mustReply);
  const shared = visible.filter((c) => !mustReply(c));
  const urgentFirst = cases.some((c) => cur.match(c) && isUrgent(c)) && " · 급한 문의 먼저";
  const groups = mine.length
    ? [
        { title: `우리 팀이 답변할 문의 ${mine.length}건`, list: mine },
        ...(shared.length ? [{ title: `함께 보는 문의 ${shared.length}건`, list: shared }] : []),
      ]
    : [{ title: archive ? `지난 문의 ${count}건 · 최근 순` : <>{cur.label} {count}건{urgentFirst}</>, list: visible }];

  const selected = cases.find((c) => c.id === selectedId) ?? null;
  useOpenLog(selected, mode, viewerRole);

  function changeTab(next: Filter) {
    if (next === tab) return;
    setTab(next);
    setKept(selected && tabOf(next).match(selected) ? [selected.id] : []);
  }

  function pick(id: string) {
    setSelectedId(id);
    setKept((k) => (k.includes(id) ? k : [...k, id]));
    // 상세가 목록 아래로 내려가는 좁은 화면에서는 그쪽으로 스크롤한다
    requestAnimationFrame(() => {
      const list = listRef.current;
      const detail = detailRef.current;
      if (list && detail && detail.getBoundingClientRect().top >= list.getBoundingClientRect().bottom) {
        detail.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });
  }

  return (
    <div className="flex flex-col gap-5">
      {!archive && (
        <div
          role="group"
          aria-label="문의 상태"
          className="grid grid-cols-4 gap-1 rounded-[21px] border border-line bg-white p-[5px]"
        >
          {tabs.map((t) => {
            const n = cases.filter(t.match).length;
            const on = t.key === tab;
            const memo = t.key !== "all" && cases.some((c) => t.match(c) && newNotes(c) > 0);
            return (
              <button
                key={t.key}
                type="button"
                aria-pressed={on}
                onClick={() => changeTab(t.key)}
                className={
                  `relative flex min-h-[76px] min-w-0 flex-col items-center justify-center gap-1 rounded-2xl ${FOCUS} ` +
                  (on ? "bg-deep-green text-white" : "text-body hover:bg-bg-soft")
                }
              >
                <span
                  className={
                    "text-[28px] leading-[1.1] max-[761px]:text-[26px] " +
                    (n === 0 ? "font-bold " : "font-black ") +
                    (on ? "" : n === 0 ? "text-muted" : "text-ink")
                  }
                >
                  {n}
                </span>
                <span className="text-sm whitespace-nowrap max-[761px]:text-[13px]">{t.label}</span>
                {/* 다른 칸을 보고 있어도 새 메모가 어느 칸에 있는지 알 수 있게 */}
                {memo && (
                  <span title="새 메모가 있어요" className="absolute top-3 right-3 flex size-2.5 rounded-full bg-[#8D78D6] max-[761px]:top-2 max-[761px]:right-2">
                    <span className="sr-only">새 메모 있음</span>
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      <div className="flex flex-wrap items-start gap-5">
        <section ref={listRef} aria-label="문의 목록" className="flex min-w-0 flex-[1_1_340px] flex-col gap-2.5 max-[761px]:basis-full">
          <label className="flex min-h-12 items-center gap-2.5 rounded-[14px] border border-line bg-white px-4 text-muted focus-within:outline-3 focus-within:outline-offset-2 focus-within:outline-[#3F8A2E]">
            <Icon name="search" size={18} />
            <span className="sr-only">문의 검색</span>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="학생 이름, 상담 주제로 검색"
              className="min-h-11 min-w-0 flex-1 border-0 bg-transparent text-[15px] text-ink outline-none placeholder:text-muted"
            />
          </label>
          {groups.map((g, i) => (
            <Fragment key={i}>
              <h2 className="mx-0.5 mt-2 mb-0 text-sm font-bold text-body">{g.title}</h2>
              {g.list.map((c) => (
                <CaseCard
                  key={c.id}
                  c={c}
                  mode={mode}
                  active={c.id === selectedId}
                  own={mustReply(c)}
                  memo={newNotes(c) > 0}
                  time={timeOf(c)}
                  showStatus={tab === "all"}
                  onPick={() => pick(c.id)}
                />
              ))}
            </Fragment>
          ))}
          {visible.length === 0 && (
            <p className="m-0 rounded-[18px] border border-dashed border-[#CFE3C4] bg-white px-4 py-8 text-center text-[15px] text-body">
              {q ? "찾는 문의가 없어요" : archive ? "지난 문의가 없어요" : EMPTY[tab]}
            </p>
          )}

          <p className="mx-0.5 mt-1.5 mb-0 flex gap-[7px] text-[13px] leading-[1.6] text-muted">
            <span className="flex pt-0.5">
              <Icon name="lock" size={16} />
            </span>
            {archive
              ? "답변을 보낸 지 2일이 지난 문의는 업무함에서 이곳으로 옮겨져요."
              : mode === "teacher"
              ? "학부모가 ‘상담만 종료’한 대화는 업무함에 나타나지 않아요."
              : viewerRole === "MANAGER"
                ? "Level 2·3 문의와 담임 선생님이 공유·이관한 문의만 보여요. 이관받은 문의는 민원대응팀이 답변해요."
                : "Level 3 문의와 담임 선생님·민원대응팀이 공유한 문의만 보여요. 답변은 담임 선생님이나 민원대응팀이 보내요."}
          </p>
        </section>

        <div
          ref={detailRef}
          className={"flex min-w-0 flex-[999_1_470px] scroll-mt-4 max-[761px]:basis-full" + (selected ? "" : " max-[761px]:hidden")}
        >
          {selected ? (
            // key: 다른 문의를 열면 작성 중이던 답변 상태를 새로 시작한다
            <CaseDetail key={selected.id} c={selected} cases={[...cases, ...others]} mode={mode} viewerRole={viewerRole} />
          ) : (
            <div className="flex w-full flex-col items-center gap-3 rounded-3xl border border-dashed border-[#CFE3C4] bg-white px-6 py-14 text-center">
              <span className="flex size-14 items-center justify-center rounded-full bg-parent-bubble text-deep-green">
                <Icon name="fileText" size={26} />
              </span>
              <p className="m-0 text-[17px] font-bold text-heading">목록에서 문의를 선택해 주세요</p>
              <p className="m-0 text-sm text-muted">{archive ? "문의를 열면 열람 기록이 남아요." : "문의를 열면 ‘답변 대기’로 바뀌고 열람 기록이 남아요."}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// 카드에는 제목·학부모·시간만. Level 2·3, 반복 문의, 새 메모(+ 민원대응팀의 이관받은 문의)만 맨 아래에 표시하고, 나머지 분류는 상세에서 본다.
export function CaseCard({
  c,
  mode,
  active,
  own,
  memo,
  time,
  showStatus,
  onPick,
}: {
  c: InboxCase;
  mode: Mode;
  active: boolean;
  own: boolean;
  memo: boolean;
  time: string;
  showStatus: boolean;
  onPick: () => void;
}) {
  const st = statusFor(c, mode, own);
  const isNew = FILTERS[mode].find((f) => f.key === "new")!.match(c);
  const level = c.risk?.level ?? 1;
  const repeat = c.risk?.repeatOf ? c.risk.repeatCount : null;
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onPick}
      className={
        `flex w-full flex-col gap-1.5 rounded-[18px] bg-white text-left text-ink ${FOCUS} ` +
        (active
          ? "border-2 border-ai-bubble px-[17px] py-[15px] shadow-[0_10px_24px_rgba(15,77,58,0.10)]"
          : own
            ? "border-[1.5px] border-[#8D78D6] px-[17.5px] py-[15.5px]"
            : "border border-line px-[18px] py-4 hover:border-[#CFE3C4]")
      }
    >
      <span className="flex items-center gap-3">
        <span className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className={"text-[17px] leading-[1.4] [overflow-wrap:anywhere] " + (isNew ? "font-bold" : "font-medium")}>
            {c.summary?.topic ?? "상담 요청"}
          </span>
          <span className="text-[13px] text-muted">
            {mode === "admin" && c.classLabel ? `${c.classLabel} ` : ""}
            {c.studentName} 학부모 · {formatCaseTime(time)}
          </span>
        </span>
        {showStatus && (
          <span
            className={
              `flex-none rounded-full px-2.5 py-1 text-xs font-bold whitespace-nowrap ${st.fg} ` +
              (own ? "bg-[#EFEAFB]" : isNew ? "bg-warn-bg" : "bg-bg-soft")
            }
          >
            {st.label}
          </span>
        )}
      </span>
      {(own || memo || level >= 2 || repeat !== null) && (
        <span className="mt-1 flex flex-wrap gap-1.5">
          {own && (
            <span className={`${CHIP} bg-[#4B3A84] text-white`}>
              <Icon name="send" size={13} />
              이관받은 문의
            </span>
          )}
          {memo && (
            <span className={`${CHIP} bg-[#EFEAFB] text-[#4B3A84]`}>
              <Icon name="message" size={13} />새 메모
            </span>
          )}
          {c.risk && level >= 2 && (
            <span className={`${CHIP} ${levelChip(c.risk).tone}`}>
              <Icon name="info" size={13} />
              {levelChip(c.risk).text}
            </span>
          )}
          {repeat !== null && (
            <span className={`${CHIP} bg-warn-bg text-warn-fg`}>
              <Icon name="clock" size={13} />
              {/* 횟수를 세기 전(0012 전)에 분류된 문의는 번호가 없다 */}
              {repeat >= 2 ? `반복 ${repeat}번째` : "반복 문의"}
            </span>
          )}
        </span>
      )}
    </button>
  );
}

const CHIP = "inline-flex items-center gap-1 rounded-[7px] px-[9px] py-[3px] text-xs font-bold whitespace-nowrap";
