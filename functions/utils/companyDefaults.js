"use strict";

// 4-4 행복나라 "창업 가능 목록 및 가격" 안내문과 1인 1역할 표의 값. 교사가 화면에서 고칠 수 있다.
const position = (name, wage, duties) => ({ name, wage, duties });

const DEFAULT_BIZ_TYPES = [
    {
        id: "meal", name: "급식", licensePrice: 40000, rewards: { best: 50000, good: 43000, join: 36000 },
        positions: [
            position("급식당번1", 6000, "급식차 정리 1"),
            position("급식당번2", 6000, "급식차 정리 2"),
            position("급식당번3", 6000, "급식차 정리 3"),
            position("급식당번4", 6000, "대걸레 1"),
            position("급식당번5", 6000, "추가배식"),
        ],
    },
    {
        id: "clean", name: "청소", licensePrice: 35000, rewards: { best: 36000, good: 30000, join: 24000 },
        positions: [
            position("바닥 반질이", 5000, "바닥에 있는 쓰레기들을 쓴다."),
            position("사물함 반질이", 5000, "사물함 위를 닦는다."),
            position("창틀 반질이", 5000, "창틀을 닦는다."),
            position("분리수거의 신1", 5000, "재활용 분리수거 (종이)"),
            position("분리수거의 신2", 5000, "재활용 분리수거 (비닐)"),
            position("분리수거의 신3", 5000, "재활용 분리수거 (플라스틱)"),
            position("분리수거의 신4", 5000, "재활용 분리수거 (일반쓰레기)"),
        ],
    },
    {
        id: "shop", name: "매점", licensePrice: 30000, rewards: { best: 22000, good: 16000, join: 10000 },
        positions: [
            position("상인1", 6000, "매점을 관리한다."),
            position("상인2", 6000, "매점 매출을 기록한다."),
        ],
    },
];

const DEFAULT_AUDIT_ITEMS = [
    "맡은 일을 빠짐없이 했다",
    "정해진 시간을 지켰다",
    "임금을 제때 줬다",
    "계약서대로 운영했다",
];

const DEFAULT_MIN_TIER_NAME = "3등급";
const DEFAULT_AUDIT_FEE = 1000;

module.exports = { DEFAULT_BIZ_TYPES, DEFAULT_AUDIT_ITEMS, DEFAULT_MIN_TIER_NAME, DEFAULT_AUDIT_FEE };
