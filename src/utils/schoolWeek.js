import dayjs from "dayjs";

// 서버(functions/utils/schoolWeek.js)와 같은 규칙: 주급은 월~금 단위, 토·일은 방금 끝난 주.
export const getSchoolWeekStart = (date = undefined) => {
  const day = dayjs(date);
  return day.subtract((day.day() + 6) % 7, "day").format("YYYY-MM-DD");
};

export const getSchoolWeekEnd = (date, numberOfWeeks = 1) =>
  dayjs(getSchoolWeekStart(date)).add((numberOfWeeks - 1) * 7 + 4, "day").format("YYYY-MM-DD");

export const formatSchoolWeek = (weekStart) => {
  const friday = dayjs(weekStart).add(4, "day");
  const start = dayjs(weekStart);
  return `${friday.month() + 1}월 ${Math.ceil(friday.date() / 7)}주차 (${start.format("M/D")}~${friday.format("M/D")})`;
};

// 급여를 한 번이라도 준 첫 주부터, 금요일이 온 주까지를 오래된 주부터 최근 limit주만 돌려준다.
export const getPayableWeeks = (firstPaidDate, today = undefined, limit = 4) => {
  if (!firstPaidDate) return [];
  const now = dayjs(today);
  const first = getSchoolWeekStart(firstPaidDate);
  let week = getSchoolWeekStart(now);
  if (now.isBefore(dayjs(week).add(4, "day"), "day")) {
    week = dayjs(week).subtract(7, "day").format("YYYY-MM-DD");
  }
  const weeks = [];
  while (weeks.length < limit && week >= first) {
    weeks.push(week);
    week = dayjs(week).subtract(7, "day").format("YYYY-MM-DD");
  }
  return weeks.reverse();
};
