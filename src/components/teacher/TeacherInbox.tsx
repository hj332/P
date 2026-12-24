"use client";

import { useMemo, useRef, useState } from "react";
import { Icon } from "@/components/brand/icons";
import type { InboxCase } from "@/app/teacher/data";
import { caseStatusOf, formatCaseTime } from "@/lib/cases";
import { LEVEL_LABEL } from "@/lib/risk";
import { CaseDetail, useOpenLog } from "./InboxView";

// 담임 선생님의 교사 업무함 (design/ondam-update, 2026-12-24): 숫자 버튼 4개 + 단순한 목록 + 상세.
// 지난 문의함과 민원대응팀·교장교감 화면은 지금처럼 InboxView 를 쓴다. 상세(CaseDetail)와 열람 기록은 함께 쓴다.

type Tab = "new" | "waiting" | "done" | "all";

const TABS: { key: Tab; label: string; empty: string; match: (c: InboxCase) => boolean }[] = [
  { key: "new", label: "미확인", empty: "새로 들어온 문의가 없어요", match: (c) => c.status === "NEW" },
  {
    key: "waiting",
    label: "답변 대기",
    empty: "답변을 기다리는 문의가 없어요",
    match: (c) => ["TEACHER_REVIEWING", "ESCALATED", "ADMIN_REVIEWING"].includes(c.status),
  },
  {
    key: "done",
    label: "답변 완료",
    empty: "답변을 보낸 문의가 아직 없어요",
    match: (c) => c.status === "RESOLVED" || c.status === "CLOSED",
  },
  { key: "all", label: "전체", empty: "아직 전달된 문의가 없어요", match: () => true },
];
const tabOf = (key: Tab) => TABS.find((t) => t.key === key)!;

const isUrgent = (c: InboxCase) => (c.risk?.level ?? 0) >= 3;
const FOCUS = "outline-offset-2 outline-[#3F8A2E] focus-visible:outline-3";

export function TeacherInbox({ cases, others }: { cases: InboxCase[]; others: InboxCase[] }) {
  // 처음 선택: 미확인 → 답변 대기 → 전체 중 문의가 있는 첫 칸
  const [tab, setTab] = useState<Tab>(() => (["new", "waiting"] as Tab[]).find((k) => cases.some(tabOf(k).match)) ?? "all");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // 이 칸에서 연 문의. 상태가 바뀌어 이 칸에 해당하지 않게 되어도 다른 칸을 누를 때까지 그 자리에 둔다.
  const [kept, setKept] = useState<string[]>([]);
  const listRef = useRef<HTMLElement>(null);
  const detailRef = useRef<HTMLDivElement>(null);

  const cur = tabOf(tab);
  const count = cases.filter(cur.match).length;
  const visible = useMemo(() => {
    const q = query.trim();
    return cases
      .filter((c) => tabOf(tab).match(c) || kept.includes(c.id))
      .filter((c) => !q || c.studentName.includes(q) || (c.summary?.topic ?? "").includes(q))
      .sort((a, b) => Number(isUrgent(b)) - Number(isUrgent(a)) || Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }, [cases, tab, kept, query]);

  const selected = cases.find((c) => c.id === selectedId) ?? null;
  useOpenLog(selected, "teacher");

  function changeTab(next: Tab) {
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
      <div
        role="group"
        aria-label="문의 상태"
        className="grid grid-cols-4 gap-1 rounded-[21px] border border-line bg-white p-[5px]"
      >
        {TABS.map((t) => {
          const n = cases.filter(t.match).length;
          const on = t.key === tab;
          return (
            <button
              key={t.key}
              type="button"
              aria-pressed={on}
              onClick={() => changeTab(t.key)}
              className={
                `flex min-h-[76px] min-w-0 flex-col items-center justify-center gap-1 rounded-2xl ${FOCUS} ` +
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
            </button>
          );
        })}
      </div>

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
          <h2 className="mx-0.5 mt-2 mb-0 text-sm font-bold text-body">
            {cur.label} {count}건{cases.some((c) => cur.match(c) && isUrgent(c)) && " · 급한 문의 먼저"}
          </h2>

          {visible.map((c) => (
            <CaseCard key={c.id} c={c} active={c.id === selectedId} showStatus={tab === "all"} onPick={() => pick(c.id)} />
          ))}
          {visible.length === 0 && (
            <p className="m-0 rounded-[18px] border border-dashed border-[#CFE3C4] bg-white px-4 py-8 text-center text-[15px] text-body">
              {query.trim() ? "찾는 문의가 없어요" : cur.empty}
            </p>
          )}

          <p className="mx-0.5 mt-1.5 mb-0 flex gap-[7px] text-[13px] leading-[1.6] text-muted">
            <span className="flex pt-0.5">
              <Icon name="lock" size={16} />
            </span>
            학부모가 ‘상담만 종료’한 대화는 업무함에 나타나지 않아요.
          </p>
        </section>

        <div
          ref={detailRef}
          className={"flex min-w-0 flex-[999_1_470px] scroll-mt-4 max-[761px]:basis-full" + (selected ? "" : " max-[761px]:hidden")}
        >
          {selected ? (
            // key: 다른 문의를 열면 작성 중이던 답변 상태를 새로 시작한다
            <CaseDetail key={selected.id} c={selected} cases={[...cases, ...others]} mode="teacher" viewerRole="TEACHER" />
          ) : (
            <div className="flex w-full flex-col items-center gap-3 rounded-3xl border border-dashed border-[#CFE3C4] bg-white px-6 py-14 text-center">
              <span className="flex size-14 items-center justify-center rounded-full bg-parent-bubble text-deep-green">
                <Icon name="fileText" size={26} />
              </span>
              <p className="m-0 text-[17px] font-bold text-heading">목록에서 문의를 선택해 주세요</p>
              <p className="m-0 text-sm text-muted">문의를 열면 ‘답변 대기’로 바뀌고 열람 기록이 남아요.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// 카드에는 제목·학부모·접수 시간만. Level 3 과 반복 문의만 제목 위에 표시하고, 나머지 분류는 상세에서 본다.
function CaseCard({ c, active, showStatus, onPick }: { c: InboxCase; active: boolean; showStatus: boolean; onPick: () => void }) {
  const st = caseStatusOf(c.status);
  const urgent = isUrgent(c);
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
          : "border border-line px-[18px] py-4 hover:border-[#CFE3C4]")
      }
    >
      {(urgent || repeat !== null) && (
        <span className="flex flex-wrap gap-1.5">
          {urgent && (
            <span className={CHIP}>
              <Icon name="info" size={13} />
              Level 3 · {LEVEL_LABEL[3]}
            </span>
          )}
          {repeat !== null && (
            <span className={CHIP}>
              <Icon name="clock" size={13} />
              {/* 횟수를 세기 전(0012 전)에 분류된 문의는 번호가 없다 */}
              {repeat >= 2 ? `반복 ${repeat}번째` : "반복 문의"}
            </span>
          )}
        </span>
      )}
      <span className="flex items-center gap-3">
        <span className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className={"text-[17px] leading-[1.4] [overflow-wrap:anywhere] " + (c.status === "NEW" ? "font-bold" : "font-medium")}>
            {c.summary?.topic ?? "상담 요청"}
          </span>
          <span className="text-[13px] text-muted">
            {c.studentName} 학부모 · {formatCaseTime(c.createdAt)}
          </span>
        </span>
        {showStatus && (
          <span
            className={
              `flex-none rounded-full px-2.5 py-1 text-xs font-bold whitespace-nowrap ${st.fg} ` +
              (c.status === "NEW" ? "bg-warn-bg" : "bg-bg-soft")
            }
          >
            {st.label}
          </span>
        )}
      </span>
    </button>
  );
}

const CHIP = "inline-flex items-center gap-1 rounded-[7px] bg-warn-bg px-[9px] py-[3px] text-xs font-bold whitespace-nowrap text-warn-fg";
