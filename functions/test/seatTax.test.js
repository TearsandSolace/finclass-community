"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {
    applyAcquisitionTaxDiscount,
    calculateRentDiscount,
    carryGroupingHistory,
    findSeatPartnerUids,
    getCreditTierRealEstateBenefit,
    hasSameGenderPartner,
    isSameTeamAsBefore,
} = require("../utils/seatTax");

// 한 분단(2열)에 4자리: d1 d2 / d3 d4
const groups = [{ id: "g1", cols: 2, desks: [
    { id: "d1", studentId: "a", isActive: true },
    { id: "d2", studentId: "b", isActive: true },
    { id: "d3", studentId: "c", isActive: true },
    { id: "d4", studentId: "d", isActive: true },
] }];

test("바로 옆 짝은 같은 줄에 붙은 자리만이다 (앞뒤는 짝이 아님)", () => {
    assert.deepEqual(findSeatPartnerUids({ groups, studentUid: "a" }), ["b"]);
    assert.deepEqual(findSeatPartnerUids({ groups, studentUid: "c" }), ["d"]);
});

test("자유 배치 좌표에서도 붙어 있는 옆자리를 짝으로 본다", () => {
    const placementData = { version: 2, seats: [
        { id: "d1", x: 4, y: 4 }, { id: "d2", x: 6, y: 4 },   // 붙어 있음
        { id: "d3", x: 12, y: 4 }, { id: "d4", x: 4, y: 8 },  // 멀리 / 뒷줄
    ] };
    assert.deepEqual(findSeatPartnerUids({ groups, placementData, studentUid: "a" }), ["b"]);
    assert.deepEqual(findSeatPartnerUids({ groups, placementData, studentUid: "c" }), []);
});

test("동성 짝 판단", () => {
    assert.equal(hasSameGenderPartner("male", ["male"]), true);
    assert.equal(hasSameGenderPartner("female", ["male"]), false);
    assert.equal(hasSameGenderPartner(null, ["male"]), false, "성별 정보가 없으면 부과하지 않음");
});

test("직전 배치와 같은 모둠원이 있으면 모둠 자리세 대상", () => {
    const grouping = {
        byStudent: { a: "team1", b: "team1", c: "team2", d: "team2" },
        previousByStudent: { a: "team3", b: "team3", c: "team3", d: "team4" },
    };
    assert.equal(isSameTeamAsBefore(grouping, "a"), true, "a와 b는 직전에도 같은 모둠");
    assert.equal(isSameTeamAsBefore(grouping, "c"), false, "c와 d는 직전엔 다른 모둠");
    assert.equal(isSameTeamAsBefore({ byStudent: grouping.byStudent }, "a"), false, "직전 기록이 없으면 대상 아님");
});

test("모둠 기록은 날이 바뀐 뒤의 자리 바꾸기에서만 직전 배치를 갱신한다", () => {
    const first = carryGroupingHistory({ byStudent: { a: "team1" } }, { byStudent: { a: "team2" } }, "2026-12-01");
    assert.deepEqual(first.previousByStudent, { a: "team1" });
    // 같은 날 한 번 더 고쳐도 직전 배치는 그날 바꾸기 전 배치
    const sameDay = carryGroupingHistory(first, { byStudent: { a: "team3" } }, "2026-12-01");
    assert.deepEqual(sameDay.previousByStudent, { a: "team1" });
    // 모둠이 그대로인 저장(임대 계약 정리 등)은 기록을 바꾸지 않음
    const unchanged = carryGroupingHistory(sameDay, { byStudent: { a: "team3" } }, "2026-12-20");
    assert.deepEqual(unchanged.previousByStudent, { a: "team1" });
    const nextMonth = carryGroupingHistory(unchanged, { byStudent: { a: "team4" } }, "2026-12-28");
    assert.deepEqual(nextMonth.previousByStudent, { a: "team3" });
});

test("신용등급 혜택: 임대료 감면은 주 단위, 임대료보다 많이 깎지 않음", () => {
    const config = { creditTierBenefits: { byTier: { tier1: { rentDiscountPerWeek: 2000, acquisitionTaxDiscountRate: 20 } } } };
    const benefit = getCreditTierRealEstateBenefit(config, { creditTier: { id: "tier1", name: "1등급" } });
    assert.equal(benefit.rentDiscountPerWeek, 2000);
    assert.equal(calculateRentDiscount({ rentDiscountPerWeek: 2000, paymentDays: 14, totalRentAmount: 10000 }), 4000);
    assert.equal(calculateRentDiscount({ rentDiscountPerWeek: 2000, paymentDays: 7, totalRentAmount: 1500 }), 1500);
    assert.equal(getCreditTierRealEstateBenefit(config, { creditTier: { id: "tier3" } }).rentDiscountPerWeek, 0);
});

test("취득세 감면 후 100 미만은 버린다", () => {
    assert.equal(applyAcquisitionTaxDiscount(1230, 20), 900, "1230×0.8=984 → 900");
    assert.equal(applyAcquisitionTaxDiscount(1230, 0), 1200);
    assert.equal(applyAcquisitionTaxDiscount(99, 0), 0);
});
