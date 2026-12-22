"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createCallableHarness } = require("./helpers/callableMemoryHarness");

const teacher = { auth: { uid: "teacher", token: { role: "teacher", classId: "c1" } } };
const seed = () => ({
    "classes/c1": { planType: "PRO" },
    "classes/c1/students/teacher": { name: "교사", role: "teacher" },
    "classes/c1/students/a": { name: "가", role: "student", jobs: ["은행원"], assets: { cash: 0 } },
    "classes/c1/jobDefinitions/j1": { name: "은행원", baseSalary: 1000 },
});

test("밀린 주급을 월요일에 줘도 그 주 금요일 주급은 따로 줄 수 있고, 같은 주는 두 번 안 나간다", async () => {
    const h = createCallableHarness(seed());
    const api = h.load("functions/src/payroll.js");
    const pay = (paymentStartDate) => api.processBulkPayroll({ ...teacher,
        data: { classId: "c1", studentUids: ["a"], paymentStartDate, numberOfWeeks: 1 } });
    const slips = () => [...h.data.keys()].filter((key) => key.startsWith("classes/c1/students/a/paySlips/"));

    await pay("2026-09-04"); // 지난주 (금요일)
    await pay("2026-09-11"); // 이번 주 금요일
    assert.deepEqual(slips().map((key) => key.split("/").pop()).sort(), ["a_2026-08-31_1", "a_2026-09-07_1"]);
    await pay("2026-09-07"); // 같은 주를 다시 누름
    assert.equal(slips().length, 2);
});
