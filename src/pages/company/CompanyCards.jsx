import { useState } from "react";
import { Button } from "../../components/ui";
import { formatSchoolWeek } from "../../utils/schoolWeek";
import { appConfirm } from "../../utils/appDialogs";
import { Empty, Field, MiniForm, Section, SIGN_TEXT, isSigned, money } from "./companyParts";

const CONTRACT_LABELS = { offered: "서명 대기", active: "근무 중", ended: "끝남", declined: "거절됨" };

const contractLabel = (contract) => (contract.expired ? "기간 만료" : CONTRACT_LABELS[contract.status]);

export const ContractRow = ({ contract, unit, busy, run, viewer }) => {
  const [sign, setSign] = useState("");
  const { id, status, overdueWeeks, payableWeeks, paidWeeks, weeks, weeklyWage } = contract;
  const open = status === "offered" || status === "active";
  const signing = viewer === "worker" && status === "offered";

  return (
    <div className="rounded-lg border border-slate-200 p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-bold text-slate-800">
          {viewer === "worker" ? contract.companyName : contract.workerName}
          <span className="ml-2 text-xs font-bold text-blue-700">{contract.positionName}</span>
          <span className="ml-2 text-xs font-medium text-slate-500">{contractLabel(contract)}</span>
        </p>
        {overdueWeeks > 0 && (
          <span className="rounded-full bg-rose-50 px-2 py-0.5 text-xs font-bold text-rose-600">
            임금 체불 {money(overdueWeeks * weeklyWage, unit)}
          </span>
        )}
      </div>
      <p className="mt-1 text-slate-600">하는 일: {contract.duties}</p>
      <p className="text-slate-600">
        주급 {money(weeklyWage, unit)} · {weeks}주 계약 · {paidWeeks}주 지급함
      </p>

      {signing && (
        <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="flex-1">
            <Field
              label={`서명: "${SIGN_TEXT}"를 입력해 주세요`}
              value={sign}
              placeholder={SIGN_TEXT}
              onChange={(event) => setSign(event.target.value)}
            />
          </div>
          <Button
            disabled={busy || !isSigned(sign)}
            onClick={() => run("answerContract", { contractId: id, accept: true, confirmationText: sign })}
          >
            계약하기
          </Button>
          <Button kind="outline" tone="slate" disabled={busy}
            onClick={() => run("answerContract", { contractId: id, accept: false })}>
            거절
          </Button>
        </div>
      )}

      <div className="mt-2 flex flex-wrap gap-2">
        {viewer === "owner" && payableWeeks > 0 && (
          <Button size="sm" disabled={busy} onClick={() => run("payWage", { contractId: id, paidWeeks })}>
            {paidWeeks + 1}주차 {formatSchoolWeek(contract.nextWeekStartKey)} 급여 지급 ({money(weeklyWage, unit)})
          </Button>
        )}
        {open && !signing && (
          <Button size="sm" kind="outline" tone="slate" disabled={busy}
            onClick={async () => {
              if (await appConfirm("이 계약을 끝낼까요?")) await run("endContract", { contractId: id });
            }}>
            {status === "offered" ? "계약서 회수" : "계약 끝내기"}
          </Button>
        )}
      </div>
    </div>
  );
};

const ApplicationRow = ({ application, company, busy, run }) => {
  const [writing, setWriting] = useState(false);
  const position = company.positions[application.positionIndex];
  return (
    <div className="rounded-lg border border-slate-200 p-3 text-sm">
      <p className="font-bold text-slate-800">
        {application.studentName}
        <span className="ml-2 text-xs font-bold text-blue-700">{application.positionName}</span>
      </p>
      <p className="mt-1 whitespace-pre-wrap text-slate-600">{application.message}</p>
      {writing ? (
        <div className="mt-3 rounded-lg bg-slate-50 p-3">
          <p className="mb-2 font-bold text-slate-700">근로계약서</p>
          <MiniForm
            busy={busy}
            signature
            submitLabel="서명하고 계약서 보내기"
            initial={{ duties: position?.duties || position?.name || "", weeklyWage: position?.wage || "", weeks: 4 }}
            fields={[
              { key: "duties", label: "하는 일", multiline: true, wide: true },
              { key: "weeklyWage", label: "주급", type: "number", min: 1 },
              { key: "weeks", label: "계약 기간(주)", type: "number", min: 1, max: 52 },
            ]}
            onSubmit={(values) => run("offerContract", {
              ...values,
              applicationId: application.id,
              weeklyWage: Number(values.weeklyWage),
              weeks: Number(values.weeks),
            })}
          />
        </div>
      ) : (
        <div className="mt-2 flex gap-2">
          <Button size="sm" disabled={busy} onClick={() => setWriting(true)}>합격</Button>
          <Button size="sm" kind="outline" tone="slate" disabled={busy}
            onClick={() => run("rejectApplication", { applicationId: application.id })}>
            불합격
          </Button>
        </div>
      )}
    </div>
  );
};

const Positions = ({ company, busy, run }) => {
  const [rows, setRows] = useState(company.positions);
  const update = (index, patch) => setRows((current) =>
    current.map((row, i) => (i === index ? { ...row, ...patch } : row)));

  return (
    <div className="space-y-2">
      <p className="text-xs text-slate-500">뽑을 자리를 체크하고 주급을 정해요.</p>
      {rows.map((row, index) => (
        <div key={row.name} className="flex items-center gap-2 text-sm">
          <label className="flex flex-1 items-center gap-2">
            <input type="checkbox" checked={row.hiring} onChange={(e) => update(index, { hiring: e.target.checked })} />
            <span className="font-bold text-slate-700">{row.name}</span>
            <span className="text-slate-500">{row.duties}</span>
          </label>
          <input type="number" min={1} aria-label={`${row.name} 주급`} value={row.wage}
            onChange={(e) => update(index, { wage: e.target.value })}
            className="w-28 rounded-lg border border-slate-200 px-2 py-1 text-sm" />
        </div>
      ))}
      <Button size="sm" disabled={busy} onClick={() => run("updatePosting", {
        companyId: company.id,
        positions: rows.map((row) => ({ wage: Number(row.wage), hiring: row.hiring })),
      })}>
        모집 내용 저장
      </Button>
    </div>
  );
};

export const MyCompany = ({ company, hub, unit, busy, run }) => {
  const applications = hub.applications.filter((row) => row.companyId === company.id && row.status === "pending");
  const contracts = hub.contracts.filter((row) => row.companyId === company.id);
  const ledger = hub.ledger.filter((row) => row.companyId === company.id).slice(0, 10);
  const amountField = [{ key: "amount", label: "금액", type: "number", min: 1 }];

  return (
    <Section title={`내 기업: ${company.name}`} description={`대표: ${company.ownerNames.join(", ")} · 업종: ${company.bizType}`}>
      <p className="text-2xl font-black text-blue-700">회사 통장 {money(company.balance, unit)}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <MiniForm busy={busy} fields={amountField} submitLabel="내 돈 넣기"
          onSubmit={({ amount }) => run("deposit", { companyId: company.id, amount: Number(amount) })} />
        <MiniForm busy={busy} fields={amountField} submitLabel="내 통장으로 꺼내기"
          onSubmit={({ amount }) => run("withdraw", { companyId: company.id, amount: Number(amount) })} />
      </div>

      <h3 className="pt-2 text-sm font-black text-slate-700">직원 모집</h3>
      <Positions key={JSON.stringify(company.positions)} company={company} busy={busy} run={run} />

      <h3 className="pt-2 text-sm font-black text-slate-700">근로지원서</h3>
      {applications.length === 0 && <Empty>새 지원서가 없어요.</Empty>}
      {applications.map((application) => (
        <ApplicationRow key={application.id} application={application} company={company} busy={busy} run={run} />
      ))}

      <h3 className="pt-2 text-sm font-black text-slate-700">근로계약과 급여</h3>
      {contracts.length === 0 && <Empty>아직 계약한 직원이 없어요.</Empty>}
      {contracts.map((contract) => (
        <ContractRow key={contract.id} contract={contract} unit={unit} busy={busy} run={run} viewer="owner" />
      ))}

      <h3 className="pt-2 text-sm font-black text-slate-700">통장 내역</h3>
      {ledger.length === 0 && <Empty>내역이 없어요.</Empty>}
      {ledger.map((entry) => (
        <div key={entry.id} className="flex justify-between text-sm text-slate-600">
          <span>{entry.memo}</span>
          <span className={entry.amount < 0 ? "text-rose-600" : "text-blue-600"}>{money(entry.amount, unit)}</span>
        </div>
      ))}
    </Section>
  );
};

export const CompanyListItem = ({ company, hub, uid, unit, busy, run }) => {
  const [mode, setMode] = useState("");
  const owner = company.ownerUids.includes(uid);
  const openings = company.positions
    .map((position, index) => ({ ...position, index }))
    .filter((position) => position.hiring);
  const applied = (index) => hub.applications.find((row) => row.companyId === company.id &&
    row.studentUid === uid && row.positionIndex === index && row.status === "pending");

  return (
    <div className="rounded-lg border border-slate-200 p-3 text-sm">
      <p className="font-bold text-slate-800">
        {company.name}
        <span className="ml-2 text-xs font-medium text-slate-500">
          {company.bizType} · 대표 {company.ownerNames.join(", ")}
        </span>
      </p>
      <p className="mt-1 whitespace-pre-wrap text-slate-600">{company.description}</p>
      {!owner && openings.map((position) => {
        const application = applied(position.index);
        const working = hub.contracts.some((row) => row.companyId === company.id && row.workerUid === uid &&
          row.positionName === position.name &&
          (row.status === "offered" || (row.status === "active" && !row.expired)));
        return (
          <div key={position.name} className="mt-2 flex flex-wrap items-center gap-2">
            <span className="text-slate-600">
              <b className="text-blue-700">모집</b> {position.name} · 주급 {money(position.wage, unit)}
            </span>
            {working && <span className="text-xs font-bold text-slate-500">계약이 있어요</span>}
            {application && (
              <Button size="sm" kind="outline" tone="slate" disabled={busy}
                onClick={() => run("cancelApplication", { applicationId: application.id })}>
                지원 취소
              </Button>
            )}
            {!working && !application && (
              <Button size="sm" disabled={busy} onClick={() => setMode(`apply-${position.index}`)}>
                근로지원서 쓰기
              </Button>
            )}
            {mode === `apply-${position.index}` && !application && (
              <div className="w-full">
                <MiniForm busy={busy} submitLabel="지원서 내기"
                  fields={[{ key: "message", label: "나를 소개하고 하고 싶은 이유를 써 주세요", multiline: true, wide: true }]}
                  onSubmit={async (values) => {
                    const ok = await run("apply", { ...values, companyId: company.id, positionIndex: position.index });
                    if (ok) setMode("");
                    return ok;
                  }} />
              </div>
            )}
          </div>
        );
      })}
      {!owner && (
        <Button size="sm" kind="outline" tone="slate" className="mt-2" disabled={busy} onClick={() => setMode("pay")}>
          돈 내기
        </Button>
      )}
      {mode === "pay" && (
        <div className="mt-3">
          <MiniForm busy={busy} submitLabel="결제하기"
            fields={[
              { key: "memo", label: "무엇을 샀나요" },
              { key: "amount", label: "금액", type: "number", min: 1 },
            ]}
            onSubmit={async ({ memo, amount }) => {
              const ok = await run("payCompany", { companyId: company.id, memo, amount: Number(amount) });
              if (ok) setMode("");
              return ok;
            }} />
        </div>
      )}
    </div>
  );
};
