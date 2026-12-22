import { useCallback, useEffect, useRef, useState } from "react";
import AppLayout from "../../components/layout/AppLayout";
import { Button, PageHeader, PageLoader } from "../../components/ui";
import { useFeedback } from "../../contexts/FeedbackContext";
import { useUser } from "../../contexts/UserContext";
import { appConfirm } from "../../utils/appDialogs";
import { getCompanyHub, runCompanyAction } from "./companyService";
import { printCertificate } from "./certificate";
import { CompanyListItem, ContractRow, MyCompany } from "./CompanyCards";
import TeacherPanel from "./TeacherPanel";
import AuditorPanel from "./AuditorPanel";
import { GRADE_OPTIONS } from "./grades";
import { Empty, Field, MiniForm, Section, Select, money } from "./companyParts";

const newRequestId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

const FoundingPanel = ({ hub, uid, unit, busy, run }) => {
  const registration = hub.registrations.find((row) => row.applicantUid === uid);
  const [coOwners, setCoOwners] = useState([]);
  const [bizTypeId, setBizTypeId] = useState("");
  const toggle = (id) => setCoOwners((current) =>
    current.includes(id) ? current.filter((value) => value !== id) : [...current, id]);
  const bizType = hub.settings.bizTypes.find((type) => type.id === bizTypeId);

  if (registration?.status === "pending") {
    return (
      <Section title="사업자등록신고서" description="선생님이 확인하고 있어요. 사업계획서는 선생님께 직접 내 주세요.">
        <p className="text-sm text-slate-600">{registration.name} · 대표 {registration.ownerNames.join(", ")}</p>
        <Button kind="outline" tone="slate" disabled={busy} onClick={() => run("cancelRegistration", {})}>
          신고서 취소
        </Button>
      </Section>
    );
  }

  return (
    <Section title="창업하기"
      description="사업계획서는 선생님께 직접 내고, 신고서는 여기에 써서 내요. 승인되면 사업권 값을 내요.">
      <table className="w-full text-left text-xs text-slate-600">
        <thead>
          <tr className="border-b border-slate-200">
            <th className="py-1">업종</th><th>사업권</th>
            {GRADE_OPTIONS.filter((grade) => grade.key !== "none").map((grade) => <th key={grade.key}>{grade.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {hub.settings.bizTypes.map((type) => (
            <tr key={type.id} className="border-b border-slate-100">
              <td className="py-1 font-bold">{type.name}</td>
              <td>{money(type.licensePrice, unit)}</td>
              <td>{money(type.rewards.best, unit)}</td>
              <td>{money(type.rewards.good, unit)}</td>
              <td>{money(type.rewards.join, unit)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!hub.eligible ? (
        <p className="text-sm font-bold text-rose-600">아직 창업할 수 있는 신용등급이 아니에요.</p>
      ) : (
        <>
          {registration?.status === "rejected" && (
            <p className="text-sm font-bold text-rose-600">반려됐어요. {registration.rejectReason}</p>
          )}
          <Select label="사업의 종류" value={bizTypeId} onChange={(event) => setBizTypeId(event.target.value)}>
            <option value="">골라 주세요</option>
            {hub.settings.bizTypes.map((type) => <option key={type.id} value={type.id}>{type.name}</option>)}
          </Select>
          <div>
            <p className="mb-1 text-xs font-bold text-slate-500">함께할 공동대표 (없으면 비워 두세요)</p>
            <div className="flex flex-wrap gap-2">
              {hub.students.filter((student) => student.uid !== uid).map((student) => (
                <label key={student.uid}
                  className="flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-sm">
                  <input type="checkbox" checked={coOwners.includes(student.uid)} onChange={() => toggle(student.uid)} />
                  {student.name}
                </label>
              ))}
            </div>
          </div>
          {bizType && (
            <p className="text-sm text-slate-600">
              사업권 {money(bizType.licensePrice, unit)} · 대표 {coOwners.length + 1}명이 나누면 한 명당 약{" "}
              {money(Math.ceil(bizType.licensePrice / (coOwners.length + 1)), unit)} · 내 돈 {money(hub.myCash, unit)}
            </p>
          )}
          <MiniForm
            busy={busy || !bizTypeId}
            signature
            submitLabel="신고서 내기"
            initial={{ location: hub.settings.defaultLocation }}
            fields={[
              { key: "name", label: "상호 (회사 이름)" },
              { key: "openDate", label: "개업 연월일", type: "date" },
              { key: "location", label: "사업장 소재지", wide: true },
              { key: "description", label: "어떤 일을 하나요", multiline: true, wide: true },
            ]}
            onSubmit={(values) => run("submitRegistration", { ...values, bizTypeId, coOwnerUids: coOwners })}
          />
        </>
      )}
    </Section>
  );
};

const CompanyPage = () => {
  const { classId, classData, userData, loading, isTeacher } = useUser();
  const { showFeedback } = useFeedback();
  const [hub, setHub] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pendingRequests = useRef(new Map());
  const uid = userData?.uid || userData?.id;
  const unit = classData?.currencyUnit || "코인";

  const reload = useCallback(async () => {
    if (!classId) return;
    try {
      setHub(await getCompanyHub(classId));
      setError("");
    } catch (loadError) {
      setError(loadError?.message || "불러오지 못했어요.");
    }
  }, [classId]);

  useEffect(() => { reload(); }, [reload]);

  const run = useCallback(async (action, data) => {
    // 실패 후 다시 눌러도 같은 요청 번호를 써서 돈이 두 번 움직이지 않게 한다.
    const key = JSON.stringify([action, data]);
    const requestId = pendingRequests.current.get(key) || newRequestId();
    pendingRequests.current.set(key, requestId);
    setBusy(true);
    try {
      await runCompanyAction(classId, action, { ...data, requestId });
      pendingRequests.current.delete(key);
      showFeedback("처리했어요.", "success");
      await reload();
      return true;
    } catch (actionError) {
      showFeedback(actionError?.message || "처리하지 못했어요.", "error");
      await reload();
      return false;
    } finally {
      setBusy(false);
    }
  }, [classId, reload, showFeedback]);

  if (loading || (!hub && !error)) return <AppLayout><PageLoader /></AppLayout>;

  const active = hub?.companies.filter((company) => company.status === "active") || [];
  const mine = active.filter((company) => company.ownerUids.includes(uid));
  const myContracts = hub?.contracts.filter((contract) => contract.workerUid === uid && contract.status !== "declined") || [];

  return (
    <AppLayout>
      <div className="mx-auto max-w-4xl space-y-5 p-4">
        <PageHeader title="기업" subtitle="회사를 만들고, 직원을 뽑고, 월급을 줘요." />
        {error && <p className="text-sm font-bold text-rose-600">{error}</p>}
        {hub && (
          <>
            {isTeacher ? (
              <TeacherPanel hub={hub} unit={unit} busy={busy} run={run} />
            ) : (
              mine.length === 0 && <FoundingPanel hub={hub} uid={uid} unit={unit} busy={busy} run={run} />
            )}

            {!isTeacher && hub.isAuditor && (
              <AuditorPanel hub={hub} uid={uid} unit={unit} busy={busy} run={run} />
            )}

            {mine.map((company) => (
              <div key={company.id} className="space-y-2">
                <MyCompany company={company} hub={hub} unit={unit} busy={busy} run={run} />
                <Button kind="outline" tone="slate" onClick={() => printCertificate(company)}>사업자등록증 인쇄</Button>
              </div>
            ))}

            {myContracts.length > 0 && (
              <Section title="내 근로계약">
                {myContracts.map((contract) => (
                  <ContractRow key={contract.id} contract={contract} unit={unit} busy={busy} run={run} viewer="worker" />
                ))}
              </Section>
            )}

            <Section title="우리 반 기업">
              {active.length === 0 && <Empty>아직 만들어진 기업이 없어요.</Empty>}
              {active.map((company) => (isTeacher ? (
                <div key={company.id} className="rounded-lg border border-slate-200 p-3 text-sm">
                  <p className="font-bold text-slate-800">
                    {company.name} · 통장 {money(company.balance, unit)}
                  </p>
                  <p className="text-slate-600">
                    {company.regNumber} · 대표 {company.ownerNames.join(", ")} · {company.bizType}
                  </p>
                  {hub.contracts.filter((row) => row.companyId === company.id && row.status !== "declined").map((contract) => (
                    <div key={contract.id} className="mt-2">
                      <ContractRow contract={contract} unit={unit} busy={busy} run={run} viewer="teacher" />
                    </div>
                  ))}
                  <div className="mt-3">
                    <MiniForm busy={busy} submitLabel="벌금 매기기"
                      fields={[{ key: "reason", label: "벌금 이유" }, { key: "amount", label: "벌금", type: "number", min: 1 }]}
                      onSubmit={({ reason, amount }) =>
                        run("fineCompany", { companyId: company.id, reason, amount: Number(amount) })} />
                  </div>
                  <div className="mt-2 flex gap-2">
                    <Button size="sm" onClick={() => printCertificate(company)}>등록증 인쇄</Button>
                    <Button size="sm" kind="outline" tone="slate" disabled={busy}
                      onClick={async () => {
                        const owed = hub.contracts.some((row) => row.companyId === company.id && row.overdueWeeks > 0);
                        const question = owed
                          ? `${company.name}에는 밀린 임금이 있어요. 그래도 폐업할까요?`
                          : `${company.name}을(를) 폐업할까요? 남은 돈은 대표에게 돌아가요.`;
                        if (await appConfirm(question)) await run("closeCompany", { companyId: company.id, force: owed });
                      }}>
                      폐업
                    </Button>
                  </div>
                </div>
              ) : (
                <CompanyListItem key={company.id} company={company} hub={hub} uid={uid} unit={unit} busy={busy} run={run} />
              )))}
            </Section>
          </>
        )}
      </div>
    </AppLayout>
  );
};

export default CompanyPage;
