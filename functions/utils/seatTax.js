"use strict";

// 자리에 따라 자동으로 매기는 급여 공제(자리세)와 신용등급별 부동산 혜택 계산.
// - 동성 자리세: 바로 옆 짝(같은 줄에서 붙어 있는 책상)이 같은 성별이면 부과
// - 모둠 자리세: 직전 자리 배치 때도 같은 모둠이었던 친구와 또 같은 모둠이면 부과

const SEAT_TAX_TARGET_TYPES = Object.freeze({
    SAME_GENDER_PARTNER: "seat_same_gender_partner",
    SAME_TEAM_AS_BEFORE: "seat_same_team_as_before",
});

const SEAT_TAX_TARGET_TYPE_SET = new Set(Object.values(SEAT_TAX_TARGET_TYPES));

// 프런트 utils/freeSeatPlacement.js 와 같은 좌표 규칙 (책상 1개 = 가로세로 2칸)
const SEAT_STEP = 3;
// 같은 줄로 보는 세로 차이, 옆 짝으로 보는 가로 거리 (붙어 있으면 2, 예전 격자 배치는 3)
const SAME_ROW_MAX_DY = 1;
const PARTNER_MAX_DX = 3.2;

const validCoordinate = (value) => typeof value === "number" && value >= 1 && value <= 200 &&
    Math.abs(value - Number(value.toFixed(3))) < 1e-8;

function getLegacySeatPlacements(groups = []) {
    const seats = [];
    let groupX = 0;
    let groupY = 0;
    let rowHeight = 0;
    groups.forEach((group) => {
        const cols = Math.max(1, Number(group?.cols) || 1);
        const rows = Math.ceil((group?.desks || []).length / cols);
        const groupWidth = cols * SEAT_STEP + 2;
        if (groupX > 0 && groupX + groupWidth > 32) {
            groupX = 0;
            groupY += rowHeight + 2;
            rowHeight = 0;
        }
        (group?.desks || []).forEach((desk, index) => {
            seats.push({
                id: desk.id,
                x: groupX + (index % cols) * SEAT_STEP,
                y: groupY + Math.floor(index / cols) * SEAT_STEP,
            });
        });
        groupX += groupWidth;
        rowHeight = Math.max(rowHeight, rows * SEAT_STEP);
    });
    return seats;
}

function resolveSeatPlacements(groups = [], placementData = null) {
    const isV2 = placementData?.version === 2;
    const saved = new Map((Array.isArray(placementData?.seats) ? placementData.seats : [])
        .filter((item) => item && typeof item.id === "string")
        .map((item) => [item.id, item]));
    return getLegacySeatPlacements(groups).map((fallback) => {
        const item = saved.get(fallback.id);
        const resolved = item && (isV2
            ? validCoordinate(item.x) && validCoordinate(item.y)
            : Number.isInteger(item.x) && Number.isInteger(item.y) &&
                item.x >= 0 && item.x <= 100 && item.y >= 0 && item.y <= 100)
            ? item : fallback;
        return {
            id: fallback.id,
            x: resolved.x + (resolved === item && isV2 ? 0 : 1),
            y: resolved.y + (resolved === item && isV2 ? 0 : 1),
        };
    });
}

/** 학생이 앉은 자리의 바로 옆 짝(같은 줄, 붙어 있는 책상)에 앉은 학생 uid 목록 */
function findSeatPartnerUids({ groups = [], placementData = null, studentUid }) {
    if (!studentUid) return [];
    const desks = groups.flatMap((group) => group?.desks || []);
    const deskById = new Map(desks.map((desk) => [desk.id, desk]));
    const myDesk = desks.find((desk) => desk?.studentId === studentUid && desk.isActive !== false);
    if (!myDesk) return [];
    const seats = resolveSeatPlacements(groups, placementData);
    const mySeat = seats.find((seat) => seat.id === myDesk.id);
    if (!mySeat) return [];
    return seats
        .filter((seat) => seat.id !== mySeat.id &&
            Math.abs(seat.y - mySeat.y) <= SAME_ROW_MAX_DY &&
            Math.abs(seat.x - mySeat.x) <= PARTNER_MAX_DX)
        .map((seat) => deskById.get(seat.id))
        .filter((desk) => desk && desk.isActive !== false && desk.studentId &&
            desk.studentId !== studentUid)
        .map((desk) => desk.studentId);
}

function normalizeGender(value) {
    const text = String(value || "").trim().toLowerCase();
    if (["male", "m", "남", "남자", "boy"].includes(text)) return "male";
    if (["female", "f", "여", "여자", "girl"].includes(text)) return "female";
    return null;
}

function hasSameGenderPartner(myGender, partnerGenders = []) {
    const mine = normalizeGender(myGender);
    if (!mine) return false;
    return partnerGenders.some((gender) => normalizeGender(gender) === mine);
}

/** 직전 배치에서도 같은 모둠이었던 친구와 지금 또 같은 모둠인지 */
function isSameTeamAsBefore(grouping = {}, studentUid) {
    const current = grouping?.byStudent || {};
    const previous = grouping?.previousByStudent || {};
    const myTeam = current[studentUid];
    const myPrevTeam = previous[studentUid];
    if (!myTeam || !myPrevTeam) return false;
    return Object.keys(current).some((uid) => uid !== studentUid &&
        current[uid] === myTeam &&
        previous[uid] === myPrevTeam);
}

function sameMapping(a = {}, b = {}) {
    const aKeys = Object.keys(a || {});
    const bKeys = Object.keys(b || {});
    if (aKeys.length !== bKeys.length) return false;
    return aKeys.every((key) => a[key] === b[key]);
}

/**
 * 새 모둠 기록에 '직전 배치' 기록을 이어 붙인다.
 * 같은 날 여러 번 고쳐 저장해도 직전 배치는 그날 바꾸기 전 배치로 유지한다.
 */
function carryGroupingHistory(prevGrouping, nextGrouping, todayKey) {
    const prev = prevGrouping || {};
    const oldByStudent = prev.byStudent || {};
    const next = { ...nextGrouping };
    if (sameMapping(oldByStudent, next.byStudent || {})) {
        next.previousByStudent = prev.previousByStudent || {};
        next.currentSinceDay = prev.currentSinceDay || todayKey;
        return next;
    }
    if (prev.currentSinceDay === todayKey && prev.previousByStudent) {
        next.previousByStudent = prev.previousByStudent;
    } else {
        next.previousByStudent = oldByStudent;
    }
    next.currentSinceDay = todayKey;
    return next;
}

function usesSeatTaxRules(rules = []) {
    return rules.some((rule) => SEAT_TAX_TARGET_TYPE_SET.has(rule?.targetType));
}

function getKstDayKey(date = new Date()) {
    const kst = new Date(date.getTime() + 9 * 60 * 60 * 1000);
    return kst.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------
// 신용등급별 부동산 혜택 (임대료 감면, 취득세 감면)
// config.creditTierBenefits = { byTier: { "<등급 이름 또는 id>": { rentDiscountPerWeek, acquisitionTaxDiscountRate } } }
// ---------------------------------------------------------------

function normalizeTierKey(value) {
    return String(value ?? "").trim();
}

function getStudentTierKeys(student = {}) {
    const tier = student?.creditTier;
    if (!tier) return [];
    if (typeof tier === "string") return [normalizeTierKey(tier)].filter(Boolean);
    return [normalizeTierKey(tier.id), normalizeTierKey(tier.name)].filter(Boolean);
}

function getCreditTierRealEstateBenefit(config = {}, student = {}) {
    const byTier = config?.creditTierBenefits?.byTier || {};
    const key = getStudentTierKeys(student).find((tierKey) => byTier[tierKey]);
    const benefit = key ? byTier[key] : null;
    return {
        tierKey: key || null,
        rentDiscountPerWeek: Math.max(0, Math.floor(Number(benefit?.rentDiscountPerWeek) || 0)),
        acquisitionTaxDiscountRate: Math.min(100, Math.max(0,
            Number(benefit?.acquisitionTaxDiscountRate) || 0)),
    };
}

/** 납부 일수만큼의 임대료 감면액 (임대료보다 많이 깎지 않음) */
function calculateRentDiscount({ rentDiscountPerWeek = 0, paymentDays = 0, totalRentAmount = 0 }) {
    if (!(rentDiscountPerWeek > 0) || !(paymentDays > 0) || !(totalRentAmount > 0)) return 0;
    const raw = Math.floor((rentDiscountPerWeek * paymentDays) / 7);
    return Math.max(0, Math.min(totalRentAmount, raw));
}

const ACQUISITION_TAX_ROUND_UNIT = 100;

/** 감면율을 적용한 취득세. 100 미만은 버린다 (10원 단위가 나오지 않게). */
function applyAcquisitionTaxDiscount(acquisitionTax, discountRate = 0) {
    const base = Math.max(0, Number(acquisitionTax) || 0);
    const rate = Math.min(100, Math.max(0, Number(discountRate) || 0));
    const discounted = base * (1 - rate / 100);
    return Math.floor(discounted / ACQUISITION_TAX_ROUND_UNIT) * ACQUISITION_TAX_ROUND_UNIT;
}

module.exports = {
    SEAT_TAX_TARGET_TYPES,
    SEAT_TAX_TARGET_TYPE_SET,
    applyAcquisitionTaxDiscount,
    calculateRentDiscount,
    carryGroupingHistory,
    findSeatPartnerUids,
    getCreditTierRealEstateBenefit,
    getKstDayKey,
    hasSameGenderPartner,
    isSameTeamAsBefore,
    normalizeGender,
    resolveSeatPlacements,
    usesSeatTaxRules,
};
