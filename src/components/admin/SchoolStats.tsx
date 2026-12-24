"use client";

import Link from "next/link";
import { useState } from "react";
import { Icon, type IconName } from "@/components/brand/icons";
import { FLAG_LABEL } from "@/lib/risk";
import { blockOf, type PeriodStats, type StatBlock, type TrendData } from "@/lib/school-stats";
import type { PeriodKey } from "@/lib/stat-periods";
import { SUBJECTS, SUBJECT_LABEL, type Subject } from "@/lib/subjects";
import { Donut, TrendChart } from "./StatsCharts";
import "./stats.css";

// 학교 익명 통계 화면 — 기간(이번 주/이번 달/이번 학기/전체) × 범위(학교 전체/학년별). 건수만, 학급 단위는 없음.
// 교장·교감과 민원대응팀이 같은 디자인을 쓰고, 민원대응팀(team)에는 처리에 필요한 칸이 더 있다 (2026-12-23 사용자 결정):
//   이관·반복 카드, 민원 처리 단계, 답변 기한, 답변까지 걸린 날, 학년별 비교. (법적·중대 사안 칸은 넣지 않기로 함)
// 위험도·주제 분야·특이민원 유형은 "학교에 전달된 문의"만 AI 가 분류한 참고용이다.
// 0015 를 아직 실행하지 않은 DB 면 새 칸만 숨기고 나머지는 보여 준다. 월간 보고서는 StatsBody.tsx.

type Tone = "green" | "deep" | "lime" | "amber" | "coral" | "violet" | "gray";

const LEVELS = [
  { key: "level1", label: "Level 1 · 상담·문의", short: "Level 1", cls: "stat-lv1", color: "#3FAE7F", text: "#06301F" },
  { key: "level2", label: "Level 2 · 민원", short: "Level 2", cls: "stat-lv2", color: "#EFA51C", text: "#3A2400" },
  { key: "level3", label: "Level 3 · 관리자 총괄", short: "Level 3", cls: "stat-lv3", color: "#D4402F", text: "#FFFFFF" },
] as const;

const SUBJECT_ICON: Record<Subject, IconName> = {
  PEER: "users",
  GUIDANCE: "message",
  LEARNING: "book",
  SAFETY: "heart",
  SCHOOL_LIFE: "calendar",
  OTHER: "dots",
};

const SPECIALS: { key: string; icon: IconName }[] = [
  { key: "SPECIAL_REPEAT", icon: "repeat" },
  { key: "SPECIAL_PERSONNEL", icon: "userX" },
  { key: "SPECIAL_LANGUAGE", icon: "messageAlert" },
  { key: "SPECIAL_UNDUE", icon: "ban" },
  { key: "SPECIAL_INTERFERENCE", icon: "hand" },
];

export function SchoolStats({ periods, trend, team }: { periods: PeriodStats[]; trend: TrendData | null; team: boolean }) {
  const [periodKey, setPeriodKey] = useState<PeriodKey>(periods.some((p) => p.key === "month") ? "month" : periods[0].key);
  const [grade, setGrade] = useState<number | null>(null);
  const period = periods.find((p) => p.key === periodKey) ?? periods[0];
  const cur = blockOf(period.stats, grade);
  const before = period.before ? blockOf(period.before, grade) : null;
  const weeks = trend ? (grade === null ? trend.all : trend.grades.find((g) => g.grade === grade)?.weeks) : null;

  // 지난 기간과 비교 (이번 주·이번 달만). 상담이 늘고 주는 것은 좋다·나쁘다가 아니므로 색을 쓰지 않는다
  const diff = (key: "consultations" | "sentToSchool" | "special" | "repeats") => {
    if (!before || !period.prev) return "";
    const d = (cur[key] ?? 0) - (before[key] ?? 0);
    return d === 0 ? `${period.prev.label}와 같아요` : `${d > 0 ? "↑" : "↓"} ${period.prev.label}보다\u00a0${Math.abs(d)}건`;
  };

  const waiting = cur.now?.waiting ?? cur.sentToSchool - cur.replied;
  const due = cur.now
    ? cur.now.overdue
      ? `기한 지남 ${cur.now.overdue}건`
      : cur.now.soon
        ? `기한 가까움 ${cur.now.soon}건`
        : "지금 기준"
    : "";

  return (
    <section aria-label="학교 익명 통계" className="stat-wrap flex flex-col gap-4 max-sm:-mx-1 max-sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h2 className="m-0 text-[22px] font-black tracking-[-0.6px] text-heading sm:text-[26px]">학교 익명 통계</h2>
          <span className="text-[13px] text-muted">{period.range} · 건수만 보여요 (이름·내용 없음)</span>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Segment label="기간" items={periods.map((p) => ({ key: p.key, label: p.label }))} value={periodKey} onChange={setPeriodKey} />
          <Link
            href="/admin/report"
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-full bg-white px-4 text-sm font-bold text-deep-green no-underline shadow-[0_3px_8px_rgba(15,77,58,0.12)]"
          >
            <Icon name="fileText" size={16} />
            월간 보고서
          </Link>
        </div>
      </div>
      <div>
        <Segment<number | null>
          label="통계 범위"
          items={[{ key: null, label: "학교 전체" }, ...period.stats.grades.map((g) => ({ key: g.grade, label: `${g.grade}학년` }))]}
          value={grade}
          onChange={setGrade}
        />
      </div>

      <div className={"grid grid-cols-2 gap-3 sm:gap-4 " + (team ? "lg:grid-cols-3" : "xl:grid-cols-4")}>
        <Kpi icon="chat" tone="green" label="AI 상담" value={cur.consultations} sub={diff("consultations")} />
        <Kpi icon="send" tone="deep" label="학교에 전달" value={cur.sentToSchool} sub={diff("sentToSchool")} />
        <Kpi icon="clock" tone="amber" label="답변 기다리는 중" value={waiting} sub={due} warn={!!cur.now && cur.now.overdue + cur.now.soon > 0} />
        {team && (
          <>
            <Kpi
              icon="forward"
              tone="lime"
              label="이관받은 문의"
              value={cur.transferred ?? 0}
              sub={cur.transferredWaiting !== undefined ? `그중 답변할 문의 ${cur.transferredWaiting}건` : ""}
              warn={!!cur.transferredWaiting}
            />
            <Kpi
              icon="repeat"
              tone="coral"
              label="반복 문의"
              value={cur.repeats}
              sub={cur.repeats3 !== undefined ? `3번째 이상 ${cur.repeats3}건` : ""}
              warn={!!cur.repeats3}
            />
          </>
        )}
        <Kpi icon="info" tone="violet" label="특이민원 후보" value={cur.special ?? 0} sub={diff("special")} />
      </div>

      {team && cur.stages && cur.now && cur.replyDays && (
        <div className="grid gap-4 md:grid-cols-2 md:*:last:col-span-2 xl:grid-cols-3 xl:*:last:col-span-1">
          <Stages s={cur.stages} />
          <Deadlines now={cur.now} />
          <ReplyDays d={cur.replyDays} />
        </div>
      )}

      <div className={"grid gap-4 " + (weeks ? "xl:grid-cols-[minmax(0,1fr)_380px]" : team ? "" : "md:grid-cols-2")}>
        {weeks && (
          <Card
            title="상담 추이"
            side={
              <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <Legend cls="stat-mid" color="#2B8256" label="AI 상담" />
                <Legend cls="stat-warm" color="#F08A24" label="학교에 전달" />
                <span>최근 {weeks.length}주</span>
              </span>
            }
          >
            <TrendChart points={weeks} height={team ? 214 : 296} />
          </Card>
        )}
        <div className={weeks ? "flex flex-col gap-4 *:first:flex-1" : "contents"}>
          <LevelCard cur={cur} />
          {!team && <Progress cur={cur} />}
        </div>
      </div>

      <div className={"grid gap-4 " + (cur.specials ? "lg:grid-cols-2" : "")}>
        <SubjectCard cur={cur} />
        {cur.specials && <SpecialCard cur={cur} specials={cur.specials} />}
      </div>

      {team && grade === null && period.stats.grades.length > 1 && <GradeCard grades={period.stats.grades} />}

      <p className="m-0 text-xs leading-[1.7] text-muted">
        {period.label} AI 상담 {cur.consultations}건: 학교 전달 없이 마무리 {cur.closedByAi}건 · 상담 중 {cur.inProgress}건 · 학교에 전달 {cur.sentToSchool}건.{" "}
        {cur.now ? `‘답변 기다리는 중’${team ? "과 ‘답변 기한’" : ""}은 고른 기간과 상관없이 지금 기준이에요. ` : ""}Level·주제 분야·특이민원 유형은 AI가 분류한 참고용이에요.
      </p>
    </section>
  );
}

function Segment<K extends string | number | null>({
  label,
  items,
  value,
  onChange,
}: {
  label: string;
  items: { key: K; label: string }[];
  value: K;
  onChange: (k: K) => void;
}) {
  return (
    <div className="stat-seg" role="group" aria-label={label}>
      {items.map((t) => (
        <button key={String(t.key)} type="button" aria-pressed={value === t.key} onClick={() => onChange(t.key)}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

function Tile({ icon, tone, size }: { icon: IconName; tone: Tone; size: number }) {
  return (
    <span className={`stat-tile stat-${tone}`} style={{ width: size, height: size, borderRadius: Math.round(size * 0.32) }}>
      <Icon name={icon} size={Math.round(size * 0.5)} />
    </span>
  );
}

function Kpi({ icon, tone, label, value, sub, warn }: { icon: IconName; tone: Tone; label: string; value: number; sub: string; warn?: boolean }) {
  return (
    <div className={`stat-kpi stat-${tone} max-sm:flex-col max-sm:items-start max-sm:gap-2`}>
      <Tile icon={icon} tone={tone} size={48} />
      <div className="flex min-w-0 flex-col">
        <span className="text-[13px] font-medium text-body">{label}</span>
        <span className="text-[29px] leading-[1.2] font-black tracking-[-0.5px] text-ink">
          {value}
          <span className="ml-0.5 text-[13px] font-medium">건</span>
        </span>
        <span className={"min-h-[18px] text-xs " + (warn ? "font-bold text-warn-fg" : "text-muted")}>{sub}</span>
      </div>
    </div>
  );
}

function Card({ title, side, children }: { title: string; side?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="stat-card flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h3 className="m-0 text-base font-black tracking-[-0.3px] text-heading">{title}</h3>
        {side && <span className="text-[13px] text-muted">{side}</span>}
      </div>
      {children}
    </div>
  );
}

function Legend({ cls, color, label }: { cls: string; color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[13px] text-body">
      <span className={`stat-dot ${cls}`} style={{ background: color }} />
      {label}
    </span>
  );
}

function Pill({ n, tone }: { n: number; tone: "violet" | "amber" | "green" | "coral" }) {
  const on = { violet: "bg-[#ECE7FC] text-[#4B3A84]", amber: "bg-[#FFECD0] text-warn-fg", green: "bg-[#E3F3E6] text-ok-fg", coral: "bg-[#F9D9D0] text-[#7A2513]" }[tone];
  return <span className={`stat-pill ${n ? on : "bg-[#EFF3ED] text-muted"}`}>{n}건</span>;
}

function LevelCard({ cur }: { cur: StatBlock }) {
  return (
    <Card title="학교에 전달된 문의 Level">
      <div className="flex flex-1 flex-wrap items-center justify-center gap-x-[18px] gap-y-3">
        <Donut parts={LEVELS.map((l) => ({ key: l.key, label: l.label, value: cur[l.key], color: l.color }))} total={cur.sentToSchool} caption="전달된 문의" />
        <ul className="m-0 flex min-w-[160px] flex-1 list-none flex-col gap-2.5 p-0">
          {LEVELS.map((l) => (
            <li key={l.key} className="flex items-center gap-2 text-[13px] text-body">
              <span className={`stat-dot ${l.cls}`} />
              <span className="flex-1 whitespace-nowrap">{l.label}</span>
              <strong className="text-sm text-ink">{cur[l.key]}</strong>
            </li>
          ))}
          {cur.unclassified > 0 && <li className="text-xs text-muted">아직 분류 전 {cur.unclassified}건</li>}
        </ul>
      </div>
    </Card>
  );
}

function Progress({ cur }: { cur: StatBlock }) {
  const pct = cur.sentToSchool ? Math.round((cur.replied / cur.sentToSchool) * 100) : 0;
  return (
    <Card title="답변 진행" side={<strong className="text-[21px] text-ink">{cur.sentToSchool ? `${pct}%` : "-"}</strong>}>
      <span className="stat-track" style={{ height: 16 }}>
        {pct > 0 && <span className="stat-fill stat-mid" style={{ width: `${pct}%`, minWidth: 16 }} />}
      </span>
      <span className="text-[13px] text-muted">
        {cur.sentToSchool ? `전달된 ${cur.sentToSchool}건 중 ${cur.replied}건에 답변했어요` : "이 기간에 전달된 문의가 없어요"}
      </span>
    </Card>
  );
}

function SubjectCard({ cur }: { cur: StatBlock }) {
  const rows = SUBJECTS.map((k) => ({ key: k, v: cur.subjects?.[k] ?? 0 }));
  // 많은 순서, "기타"는 늘 마지막
  rows.sort((a, b) => Number(a.key === "OTHER") - Number(b.key === "OTHER") || b.v - a.v);
  const max = Math.max(1, ...rows.map((r) => r.v));
  const none = cur.subjects?.NONE ?? 0;
  return (
    <Card title="주제 분야" side="무슨 일에 대한 문의인가요">
      <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
        {rows.map((r) => {
          const top = r.v > 0 && r.v === max;
          return (
            <li key={r.key} className="flex items-center gap-2.5 text-[13px] sm:text-sm">
              <Tile icon={SUBJECT_ICON[r.key]} tone={r.v === 0 ? "gray" : top ? "deep" : "green"} size={30} />
              <span className="w-[98px] flex-none text-body sm:w-[104px]">{SUBJECT_LABEL[r.key]}</span>
              <span className="stat-track flex-1">
                {r.v > 0 && <span className={`stat-fill ${top ? "stat-dark" : "stat-mid"}`} style={{ width: `${(r.v / max) * 100}%`, minWidth: 12 }} />}
              </span>
              <strong className="w-6 text-right text-[15px] text-ink">{r.v}</strong>
            </li>
          );
        })}
      </ul>
      {none > 0 && <span className="text-xs text-muted">주제 분야 분류 전 {none}건</span>}
    </Card>
  );
}

function SpecialCard({ cur, specials }: { cur: StatBlock; specials: Record<string, number> }) {
  const rows = SPECIALS.map((s) => ({ ...s, v: specials[s.key] ?? 0 }));
  const sum = rows.reduce((a, r) => a + r.v, 0);
  return (
    <Card title="특이민원 후보 유형" side="어떤 방식으로 요구했나요">
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {rows.map((r) => (
          <li key={r.key} className={"flex items-center gap-2.5 text-[13px] sm:text-sm " + (r.v ? "text-ink" : "text-muted")}>
            <Tile icon={r.icon} tone={r.v ? "violet" : "gray"} size={32} />
            <span className="flex-1">{FLAG_LABEL[r.key]}</span>
            <Pill n={r.v} tone="violet" />
          </li>
        ))}
      </ul>
      {sum > (cur.special ?? 0) && <span className="text-xs text-muted">한 문의에 유형이 둘 이상일 수 있어요 (문의 {cur.special}건)</span>}
    </Card>
  );
}

// ---------- 민원대응팀만 ----------
function Stages({ s }: { s: NonNullable<StatBlock["stages"]> }) {
  const rows: { label: string; v: number; icon: IconName; tone: Tone; cls: string }[] = [
    { label: "확인 전", v: s.unopened, icon: "clock", tone: "amber", cls: "stat-warm" },
    { label: "확인 중", v: s.reviewing, icon: "eye", tone: "green", cls: "stat-mid" },
    { label: "답변 완료", v: s.replied, icon: "circleCheck", tone: "deep", cls: "stat-dark" },
  ];
  const total = s.unopened + s.reviewing + s.replied;
  return (
    <Card title="민원 처리 단계" side={`Level 2·3 문의 ${total}건`}>
      <div className="flex flex-1 flex-col justify-center gap-5">
        <div className="flex h-[22px] gap-[3px]" aria-hidden="true">
          {total === 0 && <span className="stat-track flex-1" style={{ height: 22 }} />}
          {rows.map((r) => r.v > 0 && <span key={r.label} className={`stat-fill ${r.cls}`} style={{ flex: r.v }} />)}
        </div>
        <div className="flex flex-wrap justify-between gap-2">
          {rows.map((r) => (
            <div key={r.label} className="flex items-center gap-2">
              <Tile icon={r.icon} tone={r.tone} size={34} />
              <div className="flex flex-col">
                <span className="text-[13px] whitespace-nowrap text-muted">{r.label}</span>
                <strong className="text-lg leading-[1.2] text-ink">
                  {r.v}
                  <span className="ml-0.5 text-xs font-medium">건</span>
                </strong>
              </div>
            </div>
          ))}
        </div>
      </div>
    </Card>
  );
}

function Deadlines({ now }: { now: NonNullable<StatBlock["now"]> }) {
  const rows: { label: string; v: number; icon: IconName; tone: Tone; pill: "coral" | "amber" | "green" }[] = [
    { label: "기한 지남", v: now.overdue, icon: "alert", tone: "coral", pill: "coral" },
    { label: "3일 안에 답변해야 해요", v: now.soon, icon: "clock", tone: "amber", pill: "amber" },
    { label: "4일 이상 남았어요", v: now.later, icon: "calendar", tone: "green", pill: "green" },
  ];
  return (
    <Card title="답변 기한" side="Level 2 7일 · Level 3 14일">
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {rows.map((r) => (
          <li key={r.label} className={"flex items-center gap-2.5 text-sm " + (r.v ? "text-ink" : "text-muted")}>
            <Tile icon={r.icon} tone={r.v ? r.tone : "gray"} size={34} />
            <span className="flex-1">{r.label}</span>
            <Pill n={r.v} tone={r.pill} />
          </li>
        ))}
      </ul>
    </Card>
  );
}

function ReplyDays({ d }: { d: NonNullable<StatBlock["replyDays"]> }) {
  const rows = [
    { label: "당일", v: d.d0 },
    { label: "1~2일", v: d.d1 },
    { label: "3~6일", v: d.d3 },
    { label: "7일 이상", v: d.d7, late: true },
  ];
  const max = Math.max(1, ...rows.map((r) => r.v));
  const total = rows.reduce((a, r) => a + r.v, 0);
  return (
    <Card title="답변까지 걸린 날" side={`답변 완료 ${total}건`}>
      <ul className="m-0 mt-auto flex list-none justify-around gap-2 border-b border-[#D5E2CE] p-0">
        {rows.map((r) => (
          <li key={r.label} className="relative flex w-14 flex-col items-center justify-end gap-1">
            <strong className="text-sm text-ink">{r.v}</strong>
            <span
              className={`${r.late ? "stat-warm" : "stat-mid"} w-[34px] rounded-t-lg rounded-b-[3px]`}
              style={{ height: Math.round((r.v / max) * 88), background: "linear-gradient(180deg, var(--a), var(--b))" }}
            />
            <span className="sr-only">건, {r.label}</span>
          </li>
        ))}
      </ul>
      <div className="-mt-2 flex justify-around gap-2 text-center text-xs text-muted" aria-hidden="true">
        {rows.map((r) => (
          <span key={r.label} className="w-14 whitespace-nowrap">
            {r.label}
          </span>
        ))}
      </div>
    </Card>
  );
}

function GradeCard({ grades }: { grades: StatBlock[] }) {
  const max = Math.max(1, ...grades.map((g) => g.sentToSchool));
  return (
    <Card
      title="학년별 전달된 문의"
      side={
        <span className="flex flex-wrap gap-x-3 gap-y-1">
          {LEVELS.map((l) => (
            <Legend key={l.key} cls={l.cls} color={l.color} label={l.short} />
          ))}
        </span>
      }
    >
      <ul className="m-0 -mb-2.5 list-none gap-x-11 p-0 lg:columns-2">
        {grades.map((g) => (
          <li key={g.grade} className="mb-2.5 flex break-inside-avoid items-center gap-2.5 text-sm">
            <strong className="w-[46px] flex-none text-ink">{g.grade}학년</strong>
            <span className="flex-1">
              <span className="flex h-5 gap-0.5" style={{ width: `${(g.sentToSchool / max) * 100}%` }}>
                {LEVELS.map(
                  (l) =>
                    g[l.key] > 0 && (
                      <span
                        key={l.key}
                        title={`${g.grade}학년 ${l.label} ${g[l.key]}건`}
                        className={`stat-fill ${l.cls} flex min-w-5 items-center justify-center`}
                        style={{ flex: g[l.key], color: l.text }}
                      >
                        <span className="text-xs font-bold">{g[l.key]}</span>
                      </span>
                    ),
                )}
              </span>
            </span>
            <strong className="w-9 text-right text-ink">{g.sentToSchool}건</strong>
          </li>
        ))}
      </ul>
    </Card>
  );
}
