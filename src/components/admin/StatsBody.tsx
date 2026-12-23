import { Icon } from "@/components/brand/icons";
import type { StatBlock } from "@/lib/school-stats";
import { SUBJECTS, SUBJECT_LABEL } from "@/lib/subjects";

const LEVELS: { key: "level1" | "level2" | "level3"; label: string }[] = [
  { key: "level1", label: "Level 1 · 상담·문의" },
  { key: "level2", label: "Level 2 · 민원" },
  { key: "level3", label: "Level 3 · 관리자 총괄 필요" },
];

const countText = (v: number | undefined) => (v === undefined ? "-" : String(v));
const barValue = (v: number | undefined) => v ?? 0;

// 월간 보고서의 통계 본문 (인쇄용으로 단순하게). 화면의 통계는 SchoolStats.tsx
export function StatsBody({ cur }: { cur: StatBlock }) {
  const levelMax = Math.max(1, ...LEVELS.map((l) => barValue(cur[l.key])));
  const subjects = SUBJECTS.map((k) => ({ key: k, label: SUBJECT_LABEL[k], v: cur.subjects?.[k] }));
  const subjectMax = Math.max(1, ...subjects.map((x) => barValue(x.v)));
  const noSubject = cur.subjects?.NONE ?? 0;

  return (
    <>
      {/* 흐름: AI 상담 → (AI에서 종료 | 학교 전달) → 관리자 공유 / 답변 완료 */}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(140px,1fr))] gap-2.5">
        <Tile label="AI 상담 시작" value={cur.consultations} sub={`진행 중 ${countText(cur.inProgress)}`} />
        <Tile label="AI 상담에서 종료" value={cur.closedByAi} sub="학교에 전달 안 됨" />
        <Tile label="학교에 전달" value={cur.sentToSchool} sub="학부모가 동의한 문의" strong />
        <Tile label="민원대응팀·관리자 공유" value={cur.shared} sub={cur.transferred !== undefined ? `민원대응팀 이관 ${cur.transferred}` : "민원대응팀·교장·교감"} />
        <Tile label="답변 완료" value={cur.replied} sub="담임 선생님·민원대응팀 답변" />
      </div>

      <div className="grid gap-5 md:grid-cols-2">
        <Bars
          title="학교에 전달된 문의의 위험도 (AI 분류 · 참고용)"
          rows={LEVELS.map((l) => ({ key: l.key, label: l.label, v: cur[l.key] }))}
          max={levelMax}
          foot={cur.unclassified ? `아직 분류 전 ${countText(cur.unclassified)}건` : undefined}
        />
        <Bars
          title="학교에 전달된 문의의 주제 분야 (AI 분류 · 참고용)"
          rows={subjects}
          max={subjectMax}
          foot={noSubject ? `주제 분야 분류 전 ${countText(noSubject)}건` : undefined}
        />
      </div>

      <div className="grid gap-2.5 sm:grid-cols-3">
        <div className="flex items-center gap-3 rounded-2xl bg-bg-soft px-4 py-3 text-ok-fg">
          <Icon name="send" size={20} />
          <span className="flex-1 text-sm font-bold">민원대응팀으로 이관</span>
          <span className="text-2xl font-black">{countText(cur.transferred)}</span>
        </div>
        <div className="flex items-center gap-3 rounded-2xl bg-warn-bg px-4 py-3 text-warn-fg">
          <Icon name="clock" size={20} />
          <span className="flex-1 text-sm font-bold">동일 사안 반복 문의</span>
          <span className="text-2xl font-black">{countText(cur.repeats)}</span>
        </div>
        <div className="flex items-center gap-3 rounded-2xl bg-[#F5F2FD] px-4 py-3 text-[#4B3A84]">
          <Icon name="info" size={20} />
          <span className="flex-1 text-sm font-bold">특이민원 후보</span>
          <span className="text-2xl font-black">{countText(cur.special)}</span>
        </div>
      </div>
      <p className="m-0 text-xs leading-[1.6] text-muted">
        AI 분류는 참고용이에요. 내용은 공유받은 문의만 볼 수 있어요. (Level 2·3 은 민원대응팀, Level 3 은 교장·교감 선생님께도 자동으로 보여요)
      </p>
    </>
  );
}

function Bars({ title, rows, max, foot }: { title: string; rows: { key: string; label: string; v: number | undefined }[]; max: number; foot?: string }) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-bold text-body">{title}</span>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {rows.map((r) => (
          <li
            key={r.key}
            className="grid grid-cols-[minmax(110px,170px)_minmax(0,1fr)_40px] items-center gap-2 text-[13px]"
            title={`${r.label}: ${countText(r.v)}건`}
          >
            <span className="text-body">{r.label}</span>
            <span className="h-3 rounded-full bg-[#EEF4EA] print:border print:border-[#cfdcc8]">
              <span
                className="block h-3 rounded-full bg-ai-bubble print:[print-color-adjust:exact]"
                style={{ width: `${(barValue(r.v) / max) * 100}%`, minWidth: r.v ? 6 : 0 }}
              />
            </span>
            <span className="text-right font-bold text-ink">{countText(r.v)}</span>
          </li>
        ))}
      </ul>
      {foot && <span className="text-xs text-muted">{foot}</span>}
    </div>
  );
}

function Tile({ label, value, sub, strong }: { label: string; value: number; sub: string; strong?: boolean }) {
  return (
    <div
      className={
        "flex flex-col gap-1 rounded-2xl px-4 py-3.5 print:[print-color-adjust:exact] " +
        (strong ? "bg-deep-green text-white" : "bg-bg-soft text-ink")
      }
    >
      <span className={"text-[13px] " + (strong ? "text-[#CDE7D6]" : "text-body")}>{label}</span>
      <span className="text-[30px] leading-none font-black">
        {countText(value)}
        <span className="ml-1 text-sm font-medium">건</span>
      </span>
      <span className={"text-xs " + (strong ? "text-[#B9E08A]" : "text-muted")}>{sub}</span>
    </div>
  );
}
