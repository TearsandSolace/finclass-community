import { useState } from "react";
import { Button } from "../../components/ui";
import { Empty, Field, Section, Select, money } from "./companyParts";
import { GRADE_OPTIONS } from "./grades";

// 역할은 한 줄에 하나씩 "이름, 주급, 하는 일"
const positionsToText = (positions) =>
  positions.map((row) => [row.name, row.wage, row.duties].join(", ")).join("\n");
const textToPositions = (value) => value.split("\n").map((line) => line.trim()).filter(Boolean).map((line) => {
  const [name, wage, ...duties] = line.split(",").map((part) => part.trim());
  return { name, wage: Number(wage), duties: duties.join(", ") };
});

const toDraft = (settings) => ({
  ...settings,
  auditItemsText: settings.auditItems.join("\n"),
  bizTypes: settings.bizTypes.map((type) => ({ ...type, positionsText: positionsToText(type.positions) })),
});

const Settings = ({ hub, busy, run }) => {
  const [draft, setDraft] = useState(() => toDraft(hub.settings));
  const set = (key) => (event) => setDraft((current) => ({ ...current, [key]: event.target.value }));
  const setType = (index, patch) => setDraft((current) => ({
    ...current,
    bizTypes: current.bizTypes.map((type, i) => (i === index ? { ...type, ...patch } : type)),
  }));
  const toggleAuditor = (uid) => setDraft((current) => ({
    ...current,
    auditorUids: current.auditorUids.includes(uid)
      ? current.auditorUids.filter((value) => value !== uid)
      : [...current.auditorUids, uid],
  }));

  const save = () => {
    const { auditItemsText, bizTypes, ...rest } = draft;
    return run("saveSettings", {
      ...rest,
      nextRegNumber: Number(draft.nextRegNumber),
      auditFee: Number(draft.auditFee),
      auditItems: auditItemsText.split("\n"),
      bizTypes: bizTypes.map(({ positionsText, ...type }) => ({
        ...type,
        licensePrice: Number(type.licensePrice),
        rewards: {
          best: Number(type.rewards.best), good: Number(type.rewards.good), join: Number(type.rewards.join),
        },
        positions: textToPositions(positionsText),
      })),
    });
  };

  return (
    <Section title="창업 설정" description="업종별 사업권 가격, 보조금, 뽑는 역할을 정해요.">
      <div className="grid gap-3 sm:grid-cols-2">
        <Select label="창업할 수 있는 최소 신용등급" value={draft.minTierId} onChange={set("minTierId")}>
          <option value="">누구나</option>
          {hub.tiers.map((tier) => <option key={tier.id} value={tier.id}>{tier.name} 이상</option>)}
        </Select>
        <Field label="감사 수당 (기업 1곳당)" type="number" min={0} value={draft.auditFee} onChange={set("auditFee")} />
        <Field label="등록증 발급자 (맨 아래 이름)" value={draft.issuerName}
          placeholder="4-4 행복나라 대통령 ○○○" onChange={set("issuerName")} />
        <Field label="사업장 소재지 기본값" value={draft.defaultLocation} onChange={set("defaultLocation")} />
        <Field label="등록번호 가운데 자리" value={draft.regCode} onChange={set("regCode")} />
        <Field label="다음 등록번호" type="number" min={1} value={draft.nextRegNumber} onChange={set("nextRegNumber")} />
      </div>

      {draft.bizTypes.map((type, index) => (
        <div key={type.id} className="space-y-2 rounded-lg border border-slate-200 p-3">
          <div className="grid gap-2 sm:grid-cols-5">
            <Field label="업종" value={type.name} onChange={(e) => setType(index, { name: e.target.value })} />
            <Field label="사업권 가격" type="number" value={type.licensePrice}
              onChange={(e) => setType(index, { licensePrice: e.target.value })} />
            {GRADE_OPTIONS.filter((grade) => grade.key !== "none").map((grade) => (
              <Field key={grade.key} label={grade.label} type="number" value={type.rewards[grade.key]}
                onChange={(e) => setType(index, { rewards: { ...type.rewards, [grade.key]: e.target.value } })} />
            ))}
          </div>
          <Field label="뽑는 역할 (한 줄에 하나: 이름, 주급, 하는 일)" multiline rows={5} value={type.positionsText}
            onChange={(e) => setType(index, { positionsText: e.target.value })} />
        </div>
      ))}

      <div>
        <p className="mb-1 text-xs font-bold text-slate-500">감사 담당 (학급복지사)</p>
        <div className="flex flex-wrap gap-2">
          {hub.students.map((student) => (
            <label key={student.uid} className="flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-sm">
              <input type="checkbox" checked={draft.auditorUids.includes(student.uid)}
                onChange={() => toggleAuditor(student.uid)} />
              {student.name}
            </label>
          ))}
        </div>
      </div>
      <Field label="감사 점검표 (한 줄에 하나)" multiline rows={5} value={draft.auditItemsText}
        onChange={set("auditItemsText")} />
      <Button disabled={busy} onClick={save}>설정 저장</Button>
    </Section>
  );
};

const AuditReview = ({ audit, hub, unit, busy, run }) => {
  const [grade, setGrade] = useState(audit.grade);
  const company = hub.companies.find((row) => row.id === audit.companyId);
  const bizType = hub.settings.bizTypes.find((type) => type.id === company?.bizTypeId);

  return (
    <div className="rounded-lg border border-slate-200 p-3 text-sm text-slate-600">
      <p className="font-bold text-slate-800">{audit.companyName} · 감사 {audit.auditorName}</p>
      <ul className="mt-1">
        {audit.results.map((result) => <li key={result.item}>{result.ok ? "✅" : "❌"} {result.item}</li>)}
      </ul>
      {audit.memo && <p className="whitespace-pre-wrap">메모: {audit.memo}</p>}
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <Select label="보조금 결정" value={grade} onChange={(event) => setGrade(event.target.value)}>
          {GRADE_OPTIONS.map((option) => (
            <option key={option.key} value={option.key}>
              {option.label} {money(bizType?.rewards?.[option.key], unit)}
            </option>
          ))}
        </Select>
        <Button disabled={busy} onClick={() => run("reviewAudit", { auditId: audit.id, approve: true, grade })}>
          보조금 지급
        </Button>
        <Button kind="outline" tone="slate" disabled={busy}
          onClick={() => run("reviewAudit", { auditId: audit.id, approve: false })}>
          다시 감사
        </Button>
      </div>
    </div>
  );
};

const TeacherPanel = ({ hub, unit, busy, run }) => {
  const [reasons, setReasons] = useState({});
  const pending = hub.registrations.filter((row) => row.status === "pending");
  const audits = hub.audits.filter((row) => row.status === "submitted");

  return (
    <>
      <Section title="사업자등록신고서 심사"
        description="사업계획서를 확인한 뒤 승인하면 대표들이 사업권 값을 나눠 내고 등록증이 발급돼요.">
        {pending.length === 0 && <Empty>새 신고서가 없어요.</Empty>}
        {pending.map((row) => (
          <div key={row.applicantUid} className="rounded-lg border border-slate-200 p-3 text-sm text-slate-600">
            <p className="font-bold text-slate-800">{row.name} ({row.corporate ? "법인" : "개인"}사업자)</p>
            <p>대표: {row.ownerNames.join(", ")}</p>
            <p>업종: {row.bizType} · 소재지: {row.location} · 개업일: {row.openDate}</p>
            <p className="whitespace-pre-wrap">사업 내용: {row.description}</p>
            <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-end">
              <Button disabled={busy}
                onClick={() => run("reviewRegistration", { applicantUid: row.applicantUid, approve: true })}>
                승인
              </Button>
              <div className="flex-1">
                <Field label="반려 이유" value={reasons[row.applicantUid] || ""}
                  onChange={(event) => setReasons((current) => ({ ...current, [row.applicantUid]: event.target.value }))} />
              </div>
              <Button kind="outline" tone="slate" disabled={busy}
                onClick={() => run("reviewRegistration", {
                  applicantUid: row.applicantUid, approve: false, reason: reasons[row.applicantUid] || "",
                })}>
                반려
              </Button>
            </div>
          </div>
        ))}
      </Section>

      <Section title="감사 결과와 정부 보조금">
        {audits.length === 0 && <Empty>확인할 감사 결과가 없어요.</Empty>}
        {audits.map((audit) => (
          <AuditReview key={audit.id} audit={audit} hub={hub} unit={unit} busy={busy} run={run} />
        ))}
      </Section>

      <Settings key={JSON.stringify(hub.settings)} hub={hub} busy={busy} run={run} />
    </>
  );
};

export default TeacherPanel;
