"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createCallableHarness } = require("./helpers/callableMemoryHarness");

const ROOT = "classes/c1/real_estate/";
const teacherAuth = { auth: { uid: "teacher", token: { role: "teacher", classId: "c1" } } };

// 2열 분단: a b / c d (a·b 남자끼리 짝, c 여자·d 남자 짝)
const payrollSeed = (extra = {}) => ({
    "classes/c1": { planType: "PRO" },
    "classes/c1/students/teacher": { name: "교사", role: "teacher" },
    "classes/c1/jobDefinitions/j1": { name: "은행원", baseSalary: 1000 },
    "classes/c1/taxRules/r1": { name: "동성 자리세", isActive: true, targetType: "seat_same_gender_partner", calculationMode: "flat_amount", calculationConfig: { amount: 100 }, schemaVersion: 2 },
    "classes/c1/taxRules/r2": { name: "모둠 자리세", isActive: true, targetType: "seat_same_team_as_before", calculationMode: "flat_amount", calculationConfig: { amount: 50 }, schemaVersion: 2 },
    [`${ROOT}layout`]: { groups: [{ id: "g1", cols: 2, desks: [
        { id: "d1", number: 1, isActive: true, studentId: "a", teamId: "team1" },
        { id: "d2", number: 2, isActive: true, studentId: "b", teamId: "team1" },
        { id: "d3", number: 3, isActive: true, studentId: "c", teamId: "team2" },
        { id: "d4", number: 4, isActive: true, studentId: "d", teamId: "team2" },
    ] }] },
    [`${ROOT}grouping`]: {
        byStudent: { a: "team1", b: "team1", c: "team2", d: "team2" },
        previousByStudent: { a: "team3", b: "team4", c: "team5", d: "team5" },
    },
    ...Object.fromEntries([["a", "male"], ["b", "male"], ["c", "female"], ["d", "male"]].map(([uid, gender]) =>
        [`classes/c1/students/${uid}`, { name: uid, role: "student", gender, jobs: ["은행원"], assets: { cash: 0 } }])),
    ...extra,
});

const payslipOf = (h, uid) => [...h.data.entries()]
    .find(([key]) => key.startsWith(`classes/c1/students/${uid}/paySlips/`))?.[1];
const deductionNames = (slip) => JSON.stringify(slip).match(/"name":"[^"]*자리세"/g) || [];

test("급여를 줄 때 동성 짝·직전 같은 모둠원에게만 자리세가 자동으로 빠진다", async () => {
    const h = createCallableHarness(payrollSeed());
    await h.load("functions/src/payroll.js").processBulkPayroll({ ...teacherAuth, data: {
        classId: "c1", studentUids: ["a", "b", "c", "d"], paymentStartDate: "2026-09-07", numberOfWeeks: 1,
    } });
    assert.deepEqual(deductionNames(payslipOf(h, "a")), ['"name":"동성 자리세"'], "a: 남-남 짝, 직전엔 다른 모둠");
    assert.deepEqual(deductionNames(payslipOf(h, "c")), ['"name":"모둠 자리세"'], "c: 남-여 짝, 직전에도 d와 같은 모둠");
    assert.deepEqual(deductionNames(payslipOf(h, "d")).sort(), ['"name":"모둠 자리세"'], "d: 짝 c는 여자");
});

const rentSeed = (tier) => ({
    "classes/c1": { planType: "PRO" },
    [`${ROOT}config`]: { enabled: true, rentTaxEnabled: false,
        creditTierBenefits: { byTier: { tier1: { rentDiscountPerWeek: 2000, acquisitionTaxDiscountRate: 20 } } } },
    [`${ROOT}layout`]: { groups: [{ id: "g1", desks: [
        { id: "d1", permanentId: "p1", number: 1, isActive: true, ownerId: "owner", ownerName: "owner", studentId: "tenant", studentName: "tenant" },
        { id: "d2", permanentId: "p2", number: 2, isActive: true, studentId: "tenant2", studentName: "tenant2" },
    ] }] },
    "classes/c1/students/owner": { name: "owner", assets: { cash: 0 } },
    "classes/c1/students/tenant": { name: "tenant", assets: { cash: 10000 }, creditTier: tier },
    "classes/c1/students/tenant2": { name: "tenant2", assets: { cash: 10000 }, creditTier: tier },
    "classes/c1/students/teacher": { name: "교사", role: "teacher" },
});
const kstDateKey = (offsetDays = 0) => new Date(Date.now() + 9 * 3600000 + offsetDays * 86400000).toISOString().slice(0, 10);
const setMonthly = (api, deskId) => api.updateRealEstateDeskState({ ...teacherAuth, data: { classId: "c1", deskId,
    action: "update_rent_fee",
    payload: { rentType: "monthly", weeklyRent: 5000, depositAmount: 0, rentStartDateKey: kstDateKey(0), rentLastDateKey: kstDateKey(27) } } });
const pay = (api, uid, deskId, id) => api.payRent({ auth: { uid, token: { role: "student", classId: "c1" } },
    data: { classId: "c1", deskId, days: 7, clientRequestId: id } });

test("신용 1등급 임차인은 임대료를 덜 내고, 개인 임대인은 원래 임대료를 다 받는다", async () => {
    const h = createCallableHarness(rentSeed({ id: "tier1", name: "1등급" }));
    const api = h.load("functions/src/realestate.js");
    await setMonthly(api, "d1");
    const result = await pay(api, "tenant", "d1", "discount-rent-1");
    assert.equal(result.discountAmount, 2000);
    assert.equal(h.data.get("classes/c1/students/tenant").assets.cash, 7000, "5000-2000=3000만 냄");
    assert.equal(h.data.get("classes/c1/students/owner").assets.cash, 5000, "임대인은 5000 그대로");
    assert.equal(h.data.get(`${ROOT}layout`).groups[0].desks[0].rentPaidDays, 7);
});

test("국유지 자리는 감면된 금액만 국가 수입이 된다", async () => {
    const h = createCallableHarness(rentSeed({ id: "tier1", name: "1등급" }));
    const api = h.load("functions/src/realestate.js");
    await setMonthly(api, "d2");
    await pay(api, "tenant2", "d2", "discount-rent-2");
    assert.equal(h.data.get("classes/c1/students/tenant2").assets.cash, 7000);
});

test("혜택이 없는 등급은 임대료를 그대로 낸다", async () => {
    const h = createCallableHarness(rentSeed({ id: "tier5", name: "5등급" }));
    const api = h.load("functions/src/realestate.js");
    await setMonthly(api, "d1");
    await pay(api, "tenant", "d1", "discount-rent-3");
    assert.equal(h.data.get("classes/c1/students/tenant").assets.cash, 5000);
});
