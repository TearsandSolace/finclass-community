// 신용등급별 부동산 혜택 (서버 functions/utils/seatTax.js 와 같은 규칙)
// config.creditTierBenefits = { byTier: { "<등급 이름 또는 id>": { rentDiscountPerWeek, acquisitionTaxDiscountRate } } }

const normalizeTierKey = (value) => String(value ?? '').trim();

export const getStudentTierKeys = (student = {}) => {
  const tier = student?.creditTier;
  if (!tier) return [];
  if (typeof tier === 'string') return [normalizeTierKey(tier)].filter(Boolean);
  return [normalizeTierKey(tier.id), normalizeTierKey(tier.name)].filter(Boolean);
};

export const getCreditTierRealEstateBenefit = (creditTierBenefits, student = {}) => {
  const byTier = creditTierBenefits?.byTier || {};
  const key = getStudentTierKeys(student).find((tierKey) => byTier[tierKey]);
  const benefit = key ? byTier[key] : null;
  return {
    tierKey: key || null,
    rentDiscountPerWeek: Math.max(0, Math.floor(Number(benefit?.rentDiscountPerWeek) || 0)),
    acquisitionTaxDiscountRate: Math.min(100, Math.max(0, Number(benefit?.acquisitionTaxDiscountRate) || 0)),
  };
};

export const calculateRentDiscount = ({ rentDiscountPerWeek = 0, paymentDays = 0, totalRentAmount = 0 }) => {
  if (!(rentDiscountPerWeek > 0) || !(paymentDays > 0) || !(totalRentAmount > 0)) return 0;
  return Math.max(0, Math.min(totalRentAmount, Math.floor((rentDiscountPerWeek * paymentDays) / 7)));
};

/** 감면율을 적용한 취득세. 100 미만은 버린다 (10원 단위가 나오지 않게). */
export const applyAcquisitionTaxDiscount = (acquisitionTax, discountRate = 0) => {
  const base = Math.max(0, Number(acquisitionTax) || 0);
  const rate = Math.min(100, Math.max(0, Number(discountRate) || 0));
  return Math.floor((base * (1 - rate / 100)) / 100) * 100;
};
