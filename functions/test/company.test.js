"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createCallableHarness } = require("./helpers/callableMemoryHarness");

const teacher = { uid: "teacher", token: { role: "teacher", classId: "c1" } };
const as = (uid) => (uid === "teacher" ? teacher : { uid, token: { role: "student", classId: "c1" } });
const student = (name, tier, cash) => ({ name, role: "student", creditTier: { id: tier }, assets: { cash } });
const seed = () => ({
    "classes/c1": { planType: "PRO" },
    "classes/c1/tierCriteria/default": { tiers: [
        { id: "t1", name: "1등급", minScore: 800 }, { id: "t2", name: "2등급", minScore: 600 },
        { id: "t3", name: "3등급", minScore: 0 }] },
    "classes/c1/students/a": student("가", "t1", 50000),
    "classes/c1/students/b": student("나", "t2", 50000),
    "classes/c1/students/x": student("라", "t3", 50000),
    "classes/c1/students/w": student("다", "t3", 0),
});

const setup = async () => {
    const h = createCallableHarness(seed());
    const api = h.load("functions/src/company.js");
    let requests = 0;
    const act = (uid, action, data = {}) => api.companyAction({ auth: as(uid),
        data: { classId: "c1", action, requestId: `r${requests++}`, ...data } });
    const hub = (uid) => api.getCompanyHub({ auth: as(uid), data: { classId: "c1" } });
    const cash = (uid) => h.data.get(`classes/c1/students/${uid}`).assets.cash;
    return { h, act, hub, cash };
};

const form = { name: "행복청소", bizTypeId: "clean", description: "빵을 팔아요", location: "교실 뒤", openDate: "2026-09-10",
    coOwnerUids: ["b"], confirmationText: "확인했습니다." };

const found = async (t) => {
    await t.act("teacher", "saveSettings", {
        minTierId: "t2", issuerName: "행복나라 대통령", nextRegNumber: 4, auditorUids: ["w"], auditFee: 1000,
        auditItems: ["청소를 했다"],
        bizTypes: [{ id: "clean", name: "청소", licensePrice: 35000, rewards: { best: 36000, good: 30000, join: 24000 },
            positions: [{ name: "바닥 반질이", wage: 2000, duties: "바닥 쓸기" }, { name: "창틀 반질이", wage: 2000 }] }],
    });
    await t.act("a", "submitRegistration", form);
    await t.act("teacher", "reviewRegistration", { applicantUid: "a", approve: true });
    return (await t.hub("a")).companies[0];
};
const openFloor = (t, companyId) => t.act("b", "updatePosting",
    { companyId, positions: [{ wage: 2000, hiring: true }, { wage: 2000, hiring: false }] });

test("정한 신용등급보다 낮은 학생은 대표가 될 수 없다", async () => {
    const t = await setup();
    await t.act("teacher", "saveSettings", { minTierId: "t2",
        bizTypes: [{ id: "clean", name: "청소", licensePrice: 35000, rewards: {}, positions: [] }] });
    await assert.rejects(t.act("x", "submitRegistration", { ...form, coOwnerUids: [] }), /신용등급/);
    await assert.rejects(t.act("a", "submitRegistration", { ...form, coOwnerUids: ["x"] }), /신용등급/);
});

test("승인하면 사업권 값을 대표끼리 나눠 내고 등록증 번호가 붙는다", async () => {
    const t = await setup();
    const company = await found(t);
    assert.equal(t.cash("a"), 50000 - 17500);
    assert.equal(t.cash("b"), 50000 - 17500);
    assert.equal(JSON.stringify(company.ownerNames), JSON.stringify(["가", "나"]));
    assert.equal(company.regNumber, "2026-404-0004");
    assert.equal(company.balance, 0);
    assert.equal((await t.hub("w")).companies[0].balance, undefined);
});

test("지원 → 계약 → 서명 → 임금: 두 대표 모두 지급할 수 있고 두 번 지급되지 않는다", async () => {
    const t = await setup();
    const { id: companyId } = await found(t);
    await t.act("b", "deposit", { companyId, amount: 5000 });
    await openFloor(t, companyId);
    await assert.rejects(t.act("w", "apply", { companyId, positionIndex: 1, message: "저요" }), /뽑지 않는/);
    await t.act("w", "apply", { companyId, positionIndex: 0, message: "열심히 할게요" });
    const applicationId = `${companyId}_w_0`;
    const terms = { applicationId, duties: "바닥 쓸기", weeklyWage: 2000, weeks: 4 };
    await assert.rejects(t.act("a", "offerContract", { ...terms, confirmationText: "확인" }), /확인했습니다/);
    await t.act("a", "offerContract", { ...terms, confirmationText: "확인했습니다" });
    const contractId = (await t.hub("w")).contracts[0].id;
    await t.act("w", "answerContract", { contractId, accept: true, confirmationText: "확인했습니다" });
    await assert.rejects(t.act("x", "apply", { companyId, positionIndex: 0, message: "저도" }), /이미 다른 직원/);
    await t.act("b", "payWage", { contractId, paidWeeks: 0 });
    assert.equal(t.cash("w"), 2000);
    await assert.rejects(t.act("a", "payWage", { contractId, paidWeeks: 0 }), /이미 지급/);
    await assert.rejects(t.act("a", "payWage", { contractId, paidWeeks: 1 }), /지급할 임금이 없/);
    assert.equal((await t.hub("a")).companies[0].balance, 3000);
});

test("감사를 승인하면 업종 보조금이 회사로, 감사 수당이 감사 담당에게 간다", async () => {
    const t = await setup();
    const { id: companyId } = await found(t);
    await assert.rejects(t.act("x", "submitAudit", { companyId, grade: "best" }), /감사 담당/);
    await t.act("w", "submitAudit", { companyId, grade: "best", checked: ["청소를 했다"] });
    await assert.rejects(t.act("w", "submitAudit", { companyId, grade: "best" }), /이미 했/);
    const auditId = (await t.hub("teacher")).audits[0].id;
    await t.act("teacher", "reviewAudit", { auditId, approve: true, grade: "good" });
    assert.equal((await t.hub("a")).companies[0].balance, 30000);
    assert.equal(t.cash("w"), 1000);
    await assert.rejects(t.act("teacher", "reviewAudit", { auditId, approve: true }), /이미 처리/);
    await t.act("teacher", "fineCompany", { companyId, amount: 5000, reason: "청소 안 함" });
    assert.equal((await t.hub("a")).companies[0].balance, 25000);
});

test("폐업하면 남은 돈을 대표끼리 나눈다", async () => {
    const t = await setup();
    const { id: companyId } = await found(t);
    await t.act("a", "deposit", { companyId, amount: 1001 });
    await t.act("teacher", "closeCompany", { companyId });
    assert.equal(t.cash("a"), 32500 - 1001 + 501);
    assert.equal(t.cash("b"), 33000);
});

test("임금은 월~금 주 단위이고 금요일이 지나면 체불이다", () => {
    const { getWageStatus } = createCallableHarness({}).load("functions/src/company.js").__private;
    // 2026-09-07 은 월요일
    const contract = { status: "active", startWeekKey: "2026-09-07", weeks: 4, paidWeeks: 0 };
    assert.equal(getWageStatus(contract, "2026-09-11").overdueWeeks, 0, "금요일 당일은 체불 아님");
    assert.equal(getWageStatus(contract, "2026-09-12").overdueWeeks, 1);
    assert.equal(getWageStatus(contract, "2026-09-14").payableWeeks, 2, "지난주분 + 이번 주분");
    assert.equal(getWageStatus({ ...contract, paidWeeks: 1 }, "2026-09-14").overdueWeeks, 0);
    assert.equal(getWageStatus(contract, "2026-12-01").overdueWeeks, 4);
    assert.equal(getWageStatus({ ...contract, status: "ended", endDateKey: "2026-09-09" }, "2026-12-01").payableWeeks, 0);
});
