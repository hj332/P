"use client";

import { useLayoutEffect, useRef, useState } from "react";
import type { InboxCase } from "@/app/teacher/data";
import { Icon } from "@/components/brand/icons";
import { CaseDetail } from "@/components/teacher/CaseDetail";
import { CaseCard, useOpenLog } from "@/components/teacher/CaseInbox";
import { canWriteReply, newNotesOf } from "@/lib/cases";
import type { StatPick } from "@/lib/stat-cases";

// 통계 숫자를 눌렀을 때 뜨는 창 (2026-12-24 사용자 요청): 그 숫자에 해당하는 문의 목록 → 누르면 상세.
// 나와 공유된 문의만 열 수 있고(화면이 가진 목록이 DB RLS 로 이미 그렇다), 나머지는 건수만 알려 준다.
export function StatCases({
  pick,
  count,
  scope,
  from,
  grade,
  cases,
  viewerRole,
  onClose,
}: {
  pick: StatPick & { at: number };
  count: number;
  scope: string;
  from: string | null;
  grade: number | null;
  cases: InboxCase[];
  viewerRole: string;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = cases.find((c) => c.id === selectedId) ?? null;
  useOpenLog(selected, "admin", viewerRole);

  // 화면을 떠났다 돌아오면(Next 가 화면을 숨겨 보관) 보던 창이 다시 열린다
  useLayoutEffect(() => {
    const d = ref.current;
    d?.showModal();
    return () => d?.close();
  }, []);

  const list = cases
    .filter((c) => (pick.now || !from || Date.parse(c.createdAt) >= Date.parse(from)) && (grade === null || c.grade === grade) && pick.test(c, pick.at))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const hidden = Math.max(0, count - list.length);

  function go(id: string | null) {
    setSelectedId(id);
    ref.current?.scrollTo({ top: 0 });
  }

  return (
    <dialog
      ref={ref}
      aria-label={`${pick.title} 문의 목록`}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose(); // 창 바깥(어두운 부분)
      }}
      className={
        "stat-dialog m-auto max-h-[88dvh] w-[calc(100%-32px)] overflow-y-auto overscroll-contain rounded-3xl border-0 bg-bg-soft p-0 text-ink " +
        "max-[761px]:mt-auto max-[761px]:mb-0 max-[761px]:max-h-[92dvh] max-[761px]:w-full max-[761px]:max-w-none max-[761px]:rounded-b-none " +
        (selected ? "max-w-[860px]" : "max-w-[560px]")
      }
    >
      <div className="sticky top-0 z-10 flex items-center gap-3 border-b border-line bg-white px-5 py-3.5">
        {selected ? (
          <button type="button" onClick={() => go(null)} className={`${BTN} flex-none border border-line text-body`}>
            <span aria-hidden="true">←</span> 목록으로
          </button>
        ) : (
          <div className="flex min-w-0 flex-col gap-0.5">
            <h3 className="m-0 text-lg font-black tracking-[-0.3px] text-heading">
              {pick.title} <span className="text-ai-bubble">{count}건</span>
            </h3>
            <span className="text-[13px] text-muted">{scope}</span>
          </div>
        )}
        <button type="button" onClick={onClose} className={`${BTN} ml-auto flex-none bg-deep-green font-bold text-white`}>
          닫기
        </button>
      </div>

      {selected ? (
        <div className="p-4 sm:p-5">
          <CaseDetail key={selected.id} c={selected} cases={cases} mode="admin" viewerRole={viewerRole} />
        </div>
      ) : (
        <div className="flex flex-col gap-2.5 p-4 sm:p-5">
          {list.map((c) => (
            <CaseCard
              key={c.id}
              c={c}
              mode="admin"
              active={false}
              own={canWriteReply(c, viewerRole)}
              memo={newNotesOf(c.notes, c.myLastViewedAt, viewerRole).length > 0}
              time={c.createdAt}
              showStatus
              onPick={() => go(c.id)}
            />
          ))}
          {hidden > 0 && (
            <p className="m-0 flex items-start gap-2 rounded-[18px] border border-dashed border-[#CFE3C4] bg-white px-4 py-3.5 text-sm leading-[1.6] text-body">
              <span className="flex pt-0.5">
                <Icon name="lock" size={16} />
              </span>
              {list.length ? "나머지" : "이"} {hidden}건은 나와 공유되지 않은 문의라 건수만 보여요.
            </p>
          )}
        </div>
      )}
    </dialog>
  );
}

const BTN = "inline-flex min-h-11 items-center gap-1.5 rounded-xl px-4 text-[15px] outline-offset-2 outline-[#3F8A2E] focus-visible:outline-3";
