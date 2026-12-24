import { useState } from "react";
import { Button } from "../../components/ui";
import { Empty, Field, Section, Select, money } from "./companyParts";
import { GRADE_OPTIONS } from "./grades";

const AuditForm = ({ company, busy, run }) => {
  const [grade, setGrade] = useState("");
  const [memo, setMemo] = useState("");

  return (
    <div className="space-y-2 rounded-lg border border-slate-200 p-3 text-sm">
      <p className="font-bold text-slate-800">{company.name} ({company.bizType})</p>
      <Select label="감사 결과" value={grade} onChange={(event) => setGrade(event.target.value)}>
        <option value="">골라 주세요</option>
        {GRADE_OPTIONS.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
      </Select>
      <Field label="메모" multiline value={memo} onChange={(event) => setMemo(event.target.value)} />
      <Button disabled={busy || !grade}
        onClick={() => run("submitAudit", { companyId: company.id, grade, memo })}>
        감사 제출
      </Button>
    </div>
  );
};

const AuditorPanel = ({ hub, uid, unit, busy, run }) => {
  const targets = hub.companies.filter((company) => company.status === "active" && !company.ownerUids.includes(uid));
  const doneThisWeek = (companyId) => hub.audits.find((audit) =>
    audit.companyId === companyId && audit.weekStartKey === hub.weekStartKey);

  return (
    <Section title="기업 감사"
      description={`점검표로 확인한 결과를 여기에 내요. 선생님이 확인하면 ${money(hub.settings.auditFee, unit)}을 받아요. 한 주에 한 번이에요.`}>
      {targets.length === 0 && <Empty>감사할 기업이 없어요.</Empty>}
      {targets.map((company) => (doneThisWeek(company.id) ? (
        <p key={company.id} className="text-sm text-slate-500">
          {company.name}: 이번 주 감사 {doneThisWeek(company.id).status === "paid" ? "완료" : "제출함"}
        </p>
      ) : (
        <AuditForm key={company.id} company={company} busy={busy} run={run} />
      )))}
    </Section>
  );
};

export default AuditorPanel;
