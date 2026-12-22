"use strict";

// 학교 주는 월요일부터 금요일까지다. 어느 요일에 눌러도 같은 주는 같은 기간이 된다.
// 토·일은 방금 끝난 주로 본다. 날짜는 모두 YYYY-MM-DD.
const DAY_MS = 86400000;

const shiftDateKey = (dateKey, days) =>
    new Date(Date.parse(`${dateKey}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

const getSchoolWeekStart = (dateKey) => {
    const weekday = new Date(`${dateKey}T00:00:00Z`).getUTCDay();
    return shiftDateKey(dateKey, -((weekday + 6) % 7));
};

const getSchoolWeekEnd = (dateKey, numberOfWeeks = 1) =>
    shiftDateKey(getSchoolWeekStart(dateKey), (Number(numberOfWeeks) - 1) * 7 + 4);

module.exports = { shiftDateKey, getSchoolWeekStart, getSchoolWeekEnd };
