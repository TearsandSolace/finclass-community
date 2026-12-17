import React, { useEffect, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../../../../firebase';
import { useUser } from '../../../../contexts/UserContext';

const toTierRow = (raw) => {
  if (!raw) return null;
  if (typeof raw === 'string') {
    const value = raw.trim();
    return value ? { key: value, name: value, minScore: 0 } : null;
  }
  const id = String(raw.id ?? '').trim();
  const name = String(raw.name ?? '').trim();
  const key = id || name;
  if (!key) return null;
  return { key, name: name || id, minScore: Number(raw.minScore) || 0 };
};

/**
 * 신용등급별 부동산 혜택 설정.
 * value = { byTier: { [등급 id]: { rentDiscountPerWeek, acquisitionTaxDiscountRate } } }
 */
const CreditTierBenefitSettings = ({ value, onChange, disabled = false }) => {
  const { classId } = useUser();
  const [tiers, setTiers] = useState([]);
  const [loadError, setLoadError] = useState('');
  const byTier = value?.byTier || {};

  useEffect(() => {
    if (!classId) return undefined;
    let cancelled = false;
    getDoc(doc(db, `classes/${classId}/tierCriteria/default`))
      .then((snap) => {
        if (cancelled) return;
        const rows = (Array.isArray(snap.data()?.tiers) ? snap.data().tiers : [])
          .map(toTierRow)
          .filter(Boolean)
          .sort((a, b) => b.minScore - a.minScore);
        setTiers(rows);
        setLoadError('');
      })
      .catch((error) => {
        if (cancelled) return;
        console.error('[CreditTierBenefitSettings] 신용등급 불러오기 실패:', error);
        setLoadError('신용등급 목록을 불러오지 못했습니다.');
      });
    return () => {
      cancelled = true;
    };
  }, [classId]);

  const updateTier = (key, field, raw) => {
    const number = Math.max(0, Number(raw) || 0);
    const nextValue = field === 'acquisitionTaxDiscountRate' ? Math.min(100, number) : Math.floor(number);
    const nextTier = { ...(byTier[key] || {}), [field]: nextValue };
    // 설정은 병합 저장되므로 지우지 않고 0으로 남긴다.
    onChange?.({ byTier: { ...byTier, [key]: nextTier } });
  };

  return (
    <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-5">
      <h4 className="font-bold text-slate-800">신용등급별 부동산 혜택</h4>
      <p className="mt-1 text-xs leading-5 text-slate-500">
        임대료 감면은 임대료를 낼 때 1주마다 깎아 주는 금액이에요. 개인 임대인에게는 깎아 준 만큼 국가가 대신 냅니다.
        취득세 감면은 부동산을 살 때 취득세에서 깎아 주는 비율이고, 취득세는 100 단위로 내려서 계산해요.
      </p>

      {loadError ? (
        <p className="mt-3 text-xs font-bold text-rose-500">{loadError}</p>
      ) : tiers.length === 0 ? (
        <p className="mt-3 text-xs font-bold text-slate-400">
          신용 메뉴에서 신용등급을 먼저 만들어 주세요.
        </p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[420px] text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500">
                <th className="py-2 pr-3 font-bold">신용등급</th>
                <th className="py-2 pr-3 font-bold">임대료 감면 (1주)</th>
                <th className="py-2 font-bold">취득세 감면 (%)</th>
              </tr>
            </thead>
            <tbody>
              {tiers.map((tier) => (
                <tr key={tier.key} className="border-t border-slate-100">
                  <td className="py-2 pr-3 font-bold text-slate-700">{tier.name}</td>
                  <td className="py-2 pr-3">
                    <input
                      type="number"
                      min="0"
                      step="100"
                      disabled={disabled}
                      value={byTier[tier.key]?.rentDiscountPerWeek || ''}
                      placeholder="0"
                      onChange={(event) => updateTier(tier.key, 'rentDiscountPerWeek', event.target.value)}
                      className="w-28 rounded-lg border border-slate-200 px-2 py-1.5 text-sm font-bold outline-none focus:border-blue-500"
                    />
                  </td>
                  <td className="py-2">
                    <input
                      type="number"
                      min="0"
                      max="100"
                      step="1"
                      disabled={disabled}
                      value={byTier[tier.key]?.acquisitionTaxDiscountRate || ''}
                      placeholder="0"
                      onChange={(event) => updateTier(tier.key, 'acquisitionTaxDiscountRate', event.target.value)}
                      className="w-20 rounded-lg border border-slate-200 px-2 py-1.5 text-sm font-bold outline-none focus:border-blue-500"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};

export default CreditTierBenefitSettings;
