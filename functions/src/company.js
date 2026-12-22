"use strict";

// 학생 기업: (오프라인 사업계획서) → 사업자등록신고서 → 교사 승인(이때 사업권 구매) → 근로지원 → 근로계약 → 주급 지급
// → 감사 → 정부 보조금. 운영이 부실하면 벌금.
// 기업의 대표는 여러 명일 수 있다(ownerUids).
// 클라이언트는 이 컬렉션들을 직접 읽거나 쓰지 못하고, 아래 두 callable만 사용한다.
const admin = require("../firebaseAdminCompat");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { getAuthContext } = require("../utils/permissions");
const { getGlobalConfig } = require("../utils/planManager");
const { stageActivityLog } = require("../utils/logUtils");
const { stageTaxIncome } = require("../utils/taxIncome");
const { stageTaxExpense } = require("../utils/taxExpense");
const { getKstDayKey } = require("../utils/seatTax");
const { getSchoolWeekStart, shiftDateKey } = require("../utils/schoolWeek");
const {
    DEFAULT_BIZ_TYPES,
    DEFAULT_AUDIT_ITEMS,
    DEFAULT_MIN_TIER_NAME,
    DEFAULT_AUDIT_FEE,
} = require("../utils/companyDefaults");

if (admin.apps.length === 0) {
    admin.initializeApp();
}

const db = admin.firestore();
const FieldValue = admin.firestore.FieldValue;
const OPTS = { region: "asia-northeast3", cors: true, memory: "512MiB", timeoutSeconds: 60 };

const SIGN_TEXT = "확인했습니다";
const MAX_AMOUNT = 1000000000;
const MAX_CONTRACT_WEEKS = 52;
const MAX_OWNERS = 6;
const GRADES = ["best", "good", "join", "none"];
const GRADE_LABELS = { best: "최고 운영상", good: "우수 운영상", join: "참여상", none: "보상 없음" };
const DAY_MS = 86400000;

const fail = (message, code = "failed-precondition") => {
    throw new HttpsError(code, message);
};

const text = (value, max = 200) => String(value ?? "").trim().slice(0, max);

const requiredText = (value, label, max = 200) => {
    const result = text(value, max);
    if (!result) fail(`${label}을(를) 입력해 주세요.`, "invalid-argument");
    return result;
};

const wholeNumber = (value, label, { min = 1, max = MAX_AMOUNT } = {}) => {
    const number = Number(value);
    if (!Number.isInteger(number) || number < min || number > max) {
        fail(`${label}은(는) ${min.toLocaleString()} 이상의 숫자로 입력해 주세요.`, "invalid-argument");
    }
    return number;
};

const idText = (value, label) => {
    const result = text(value, 200);
    if (!result || result.includes("/")) fail(`${label} 정보가 올바르지 않습니다.`, "invalid-argument");
    return result;
};

const assertSigned = (value) => {
    if (String(value || "").replace(/[\s.]/g, "") !== SIGN_TEXT) {
        fail(`확인 칸에 "${SIGN_TEXT}"를 입력해 주세요.`, "invalid-argument");
    }
};

const classPath = (classId, path) => db.doc(`classes/${classId}/${path}`);
const classCol = (classId, name) => db.collection(`classes/${classId}/${name}`);
const studentRef = (classId, uid) => classPath(classId, `students/${uid}`);
const cashOf = (student) => Number(student?.assets?.cash ?? student?.cash ?? 0) || 0;
const list = (snapshot) => snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
const millis = (value) => value?.toMillis?.() || 0;
const newestFirst = (a, b) => millis(b.createdAt) - millis(a.createdAt);

// 임금은 학교 주(월~금) 단위다. 이번 주분은 금요일 전에도 줄 수 있고,
// 금요일이 지나도록 안 주면 체불이다.
const getWageStatus = (contract, todayKey = getKstDayKey(new Date())) => {
    const empty = { payableWeeks: 0, overdueWeeks: 0, expired: false, nextWeekStartKey: "" };
    if (!contract?.startWeekKey) return empty;
    const weeks = Number(contract.weeks) || 0;
    const paid = Number(contract.paidWeeks) || 0;
    const running = contract.status === "active";
    const lastKey = running ? todayKey : contract.endDateKey || todayKey;
    // 금요일이 지난 주의 수
    const passed = Math.max(0, Math.floor(
        (Date.parse(lastKey) - Date.parse(shiftDateKey(contract.startWeekKey, 4)) - DAY_MS) / (7 * DAY_MS)) + 1);
    const completed = Math.min(weeks, passed);
    const started = lastKey < contract.startWeekKey ? 0 : Math.floor(
        (Date.parse(getSchoolWeekStart(lastKey)) - Date.parse(contract.startWeekKey)) / (7 * DAY_MS)) + 1;
    const payable = running ? Math.min(weeks, started) : completed;
    return {
        payableWeeks: Math.max(0, payable - paid),
        overdueWeeks: Math.max(0, completed - paid),
        expired: running && completed >= weeks,
        nextWeekStartKey: shiftDateKey(contract.startWeekKey, paid * 7),
    };
};

// 평일에 서명하면 그 주부터, 토·일에 서명하면 다음 주부터 일한다.
const getFirstWeekStart = (todayKey) => {
    const monday = getSchoolWeekStart(todayKey);
    return todayKey > shiftDateKey(monday, 4) ? shiftDateKey(monday, 7) : monday;
};

const sortTiers = (tiers = []) => [...tiers]
    .filter((tier) => tier?.id)
    .sort((a, b) => Number(b.minScore ?? 0) - Number(a.minScore ?? 0));

const resolveStudentTier = (student, tiers) => {
    const raw = student?.creditTier;
    const key = typeof raw === "string" ? raw : raw?.id || raw?.name;
    // 등급 정보가 없는 학생은 가장 낮은 등급으로 본다.
    return tiers.find((tier) => tier.id === key || tier.name === key) || tiers[tiers.length - 1] || null;
};

const readSettings = (stored, tiers) => ({
    // 설정을 저장하기 전에는 안내문대로 3등급 이상
    minTierId: stored.minTierId ?? (tiers.find((tier) => tier.name === DEFAULT_MIN_TIER_NAME)?.id || ""),
    issuerName: stored.issuerName || "",
    defaultLocation: stored.defaultLocation || "",
    regCode: stored.regCode || "404",
    nextRegNumber: Number(stored.nextRegNumber) || 1,
    bizTypes: stored.bizTypes?.length ? stored.bizTypes : DEFAULT_BIZ_TYPES,
    auditItems: stored.auditItems?.length ? stored.auditItems : DEFAULT_AUDIT_ITEMS,
    auditFee: Number(stored.auditFee ?? DEFAULT_AUDIT_FEE),
    auditorUids: stored.auditorUids || [],
});

const isTierEligible = (student, settings, tiers) => {
    if (!settings?.minTierId) return true;
    const required = tiers.find((tier) => tier.id === settings.minTierId);
    const mine = resolveStudentTier(student, tiers);
    return Boolean(required && mine && Number(mine.minScore ?? 0) >= Number(required.minScore ?? 0));
};

const isOwner = (company, uid) => Array.isArray(company?.ownerUids) && company.ownerUids.includes(uid);

const findActiveOwner = (companies, uids) => uids.find((uid) =>
    companies.some((company) => company.status === "active" && isOwner(company, uid)));

const getCaller = async (request) => {
    const ctx = getAuthContext(request);
    const classId = idText(request.data?.classId, "학급");
    const isTeacher = ctx.role === "admin" || ctx.role === "teacher";
    if (ctx.role === "teacher" && ctx.classId && ctx.classId !== classId) {
        fail("다른 학급에는 접근할 수 없습니다.", "permission-denied");
    }
    if (isTeacher) return { classId, uid: ctx.uid, isTeacher };
    const snapshot = await studentRef(classId, ctx.uid).get();
    if (!snapshot.exists) fail("우리 학급 학생만 이용할 수 있습니다.", "permission-denied");
    return { classId, uid: ctx.uid, isTeacher };
};

exports.getCompanyHub = onCall(OPTS, async (request) => {
    const { classId, uid, isTeacher } = await getCaller(request);
    const [settingsSnap, tierSnap, meSnap, companySnap, applicationSnap, contractSnap, auditSnap,
        registrationSnap, studentSnap] = await Promise.all([
            classPath(classId, "companySettings/default").get(),
            classPath(classId, "tierCriteria/default").get(),
            studentRef(classId, uid).get(),
            classCol(classId, "companies").get(),
            classCol(classId, "companyApplications").get(),
            classCol(classId, "companyContracts").get(),
            classCol(classId, "companyAudits").get(),
            classCol(classId, "companyRegistrations").get(),
            classCol(classId, "students").get(),
        ]);
    const tiers = sortTiers(tierSnap.exists ? tierSnap.data().tiers : []);
    const settings = readSettings(settingsSnap.exists ? settingsSnap.data() : {}, tiers);
    const me = meSnap.exists ? meSnap.data() : {};
    const companies = list(companySnap).sort(newestFirst);
    const mine = new Set(companies.filter((company) => isOwner(company, uid)).map((company) => company.id));
    const canSee = (row) => isTeacher || mine.has(row.companyId) || row.studentUid === uid || row.workerUid === uid;
    const todayKey = getKstDayKey(new Date());

    const ledgerIds = companies.filter((company) => isTeacher || mine.has(company.id)).map((company) => company.id);
    const ledgers = await Promise.all(ledgerIds.map((companyId) =>
        classCol(classId, "companyLedger").where("companyId", "==", companyId).get()));

    const students = list(studentSnap)
        .filter((student) => !student.role || student.role === "student")
        .map((student) => ({ uid: student.id, name: student.name || "이름 없음" }))
        .sort((x, y) => x.name.localeCompare(y.name, "ko"));

    return {
        settings,
        weekStartKey: getSchoolWeekStart(todayKey),
        isAuditor: settings.auditorUids.includes(uid),
        tiers: tiers.map((tier) => ({ id: tier.id, name: tier.name || tier.id })),
        eligible: isTierEligible(me, settings, tiers),
        myCash: cashOf(me),
        students,
        registrations: list(registrationSnap)
            .filter((row) => isTeacher || row.ownerUids?.includes(uid)).sort(newestFirst)
            .map(({ createdAt, updatedAt, ...row }) => row),
        audits: list(auditSnap)
            .filter((audit) => isTeacher || mine.has(audit.companyId) || audit.auditorUid === uid)
            .sort(newestFirst).map(({ createdAt, updatedAt, ...audit }) => audit),
        companies: companies.map(({ createdAt, updatedAt, balance, ...company }) => ({
            ...company,
            ...(isTeacher || mine.has(company.id) ? { balance: Number(balance) || 0 } : {}),
        })),
        applications: list(applicationSnap).filter(canSee).sort(newestFirst)
            .map(({ createdAt, updatedAt, ...application }) => application),
        contracts: list(contractSnap).filter(canSee).sort(newestFirst)
            .map(({ createdAt, updatedAt, ...contract }) => ({ ...contract, ...getWageStatus(contract, todayKey) })),
        ledger: ledgers.flatMap(list).sort(newestFirst).slice(0, 100)
            .map(({ createdAt, ...entry }) => ({ ...entry, createdAtMs: millis(createdAt) })),
    };
});

// 모든 액션은 트랜잭션 하나로 처리한다. 트랜잭션 안에서는 읽기를 모두 마친 뒤에 쓴다.
const readDoc = async (tx, ref, message) => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists) fail(message, "not-found");
    return snapshot.data();
};

const isPositionTaken = (contracts, positionName) => contracts.some((contract) =>
    contract.positionName === positionName &&
    (contract.status === "offered" || (contract.status === "active" && !getWageStatus(contract).expired)));

const readCompany = async (tx, { classId, uid, isTeacher }, companyId, { ownerOnly = false } = {}) => {
    const ref = classPath(classId, `companies/${idText(companyId, "기업")}`);
    const company = await readDoc(tx, ref, "기업을 찾을 수 없습니다.");
    if (company.status !== "active") fail("폐업한 기업입니다.");
    if (ownerOnly && !isOwner(company, uid) && !isTeacher) fail("대표만 할 수 있습니다.", "permission-denied");
    return { ref, company: { id: ref.id, ...company } };
};

const readContracts = async (tx, classId, companyId) =>
    list(await tx.get(classCol(classId, "companyContracts").where("companyId", "==", companyId)));

const writeLedger = (tx, classId, ref, entry) => {
    tx.set(ref || classCol(classId, "companyLedger").doc(), { ...entry, createdAt: FieldValue.serverTimestamp() });
};

const moveCash = (tx, env, uid, amount, description) => {
    // 부르는 쪽에서 학생 문서가 있는지 먼저 확인한다.
    tx.update(studentRef(env.classId, uid), {
        "assets.cash": FieldValue.increment(amount),
        lastUpdated: FieldValue.serverTimestamp(),
    });
    stageActivityLog(tx, env.classId, {
        studentUid: uid,
        type: amount >= 0 ? "income" : "expense",
        category: "company",
        amount,
        description,
        currency: env.currencyUnit,
    }, env.logContext);
};

// 학생·기업이 정부에 내는 돈
const collectTreasury = (tx, env, amount, taxType, description) => {
    stageTaxIncome(tx, env.classId, {
        amount, taxType, description, source: "company",
    }, "system", { skipFeatureGate: true, skipPeriodSettlement: true });
};

// 같은 요청을 두 번 보내도 돈은 한 번만 움직인다.
const readRequest = async (tx, env, data) => {
    const requestId = idText(data.requestId, "요청");
    const ref = classPath(env.classId, `companyLedger/${env.uid}_${requestId}`);
    return { ref, done: (await tx.get(ref)).exists };
};

const studentOnly = (env) => {
    if (env.isTeacher) fail("학생 계정으로만 할 수 있습니다.", "permission-denied");
};

const teacherOnly = (env) => {
    if (!env.isTeacher) fail("선생님만 할 수 있습니다.", "permission-denied");
};

const ACTIONS = {
    async saveSettings(tx, env, data) {
        teacherOnly(env);
        const bizTypes = (Array.isArray(data.bizTypes) ? data.bizTypes : []).slice(0, 10).map((type, index) => ({
            id: idText(type.id || `biz${index}`, "업종"),
            name: requiredText(type.name, "업종 이름", 40),
            licensePrice: wholeNumber(type.licensePrice || 0, "사업권 가격", { min: 0 }),
            rewards: {
                best: wholeNumber(type.rewards?.best || 0, "최고 운영상", { min: 0 }),
                good: wholeNumber(type.rewards?.good || 0, "우수 운영상", { min: 0 }),
                join: wholeNumber(type.rewards?.join || 0, "참여상", { min: 0 }),
            },
            positions: (Array.isArray(type.positions) ? type.positions : []).slice(0, 20).map((row) => ({
                name: requiredText(row.name, "역할 이름", 40),
                wage: wholeNumber(row.wage, "주급"),
                duties: text(row.duties, 300),
            })),
        }));
        const strings = (value, max) => (Array.isArray(value) ? value : [])
            .map((item) => text(item, 100)).filter(Boolean).slice(0, max);
        tx.set(classPath(env.classId, "companySettings/default"), {
            minTierId: text(data.minTierId, 100),
            // 사업자등록증에 찍히는 값들
            issuerName: text(data.issuerName, 60),
            defaultLocation: text(data.defaultLocation, 100),
            regCode: text(data.regCode, 10) || "404",
            nextRegNumber: wholeNumber(data.nextRegNumber || 1, "다음 등록번호"),
            bizTypes,
            auditItems: strings(data.auditItems, 20),
            auditFee: wholeNumber(data.auditFee ?? DEFAULT_AUDIT_FEE, "감사 수당", { min: 0 }),
            auditorUids: strings(data.auditorUids, 10),
            updatedAt: FieldValue.serverTimestamp(),
        });
    },

    // 사업자등록신고서. 창업권이 있는 학생이 내고, 공동대표를 함께 적을 수 있다.
    async submitRegistration(tx, env, data) {
        studentOnly(env);
        assertSigned(data.confirmationText);
        const form = {
            corporate: data.corporate !== false && data.corporate !== "no",
            name: requiredText(data.name, "상호(회사 이름)", 40),
            bizTypeId: idText(data.bizTypeId, "업종"),
            description: requiredText(data.description, "사업 내용", 1000),
            location: requiredText(data.location, "사업 장소", 100),
            openDate: requiredText(data.openDate, "개업 예정일", 20),
        };
        const coOwners = Array.isArray(data.coOwnerUids) ? data.coOwnerUids.map((uid) => idText(uid, "공동대표")) : [];
        const ownerUids = [...new Set([env.uid, ...coOwners])];
        if (ownerUids.length > MAX_OWNERS) fail(`대표는 ${MAX_OWNERS}명까지 적을 수 있습니다.`);
        const ref = classPath(env.classId, `companyRegistrations/${env.uid}`);
        const [settingsSnap, tierSnap, previous, companies, ...owners] = await Promise.all([
            tx.get(classPath(env.classId, "companySettings/default")),
            tx.get(classPath(env.classId, "tierCriteria/default")),
            tx.get(ref),
            tx.get(classCol(env.classId, "companies")),
            ...ownerUids.map((uid) => readDoc(tx, studentRef(env.classId, uid), "대표 학생을 찾을 수 없습니다.")),
        ]);
        const tiers = sortTiers(tierSnap.exists ? tierSnap.data().tiers : []);
        const settings = readSettings(settingsSnap.exists ? settingsSnap.data() : {}, tiers);
        const bizType = settings.bizTypes.find((type) => type.id === form.bizTypeId);
        if (!bizType) fail("업종을 골라 주세요.");
        const low = owners.find((owner) => !isTierEligible(owner, settings, tiers));
        if (low) fail(`${low.name || "학생"} 학생은 창업할 수 있는 신용등급이 아닙니다.`);
        if (previous.exists && previous.data().status === "pending") fail("이미 낸 신고서가 있습니다.");
        if (findActiveOwner(list(companies), ownerUids)) fail("이미 다른 기업의 대표인 학생이 있습니다.");
        tx.set(ref, {
            ...form,
            bizType: bizType.name,
            applicantUid: env.uid,
            ownerUids,
            ownerNames: owners.map((owner) => owner.name || "학생"),
            status: "pending",
            rejectReason: "",
            createdAt: FieldValue.serverTimestamp(),
        });
    },

    async cancelRegistration(tx, env) {
        studentOnly(env);
        const ref = classPath(env.classId, `companyRegistrations/${env.uid}`);
        const registration = await readDoc(tx, ref, "신고서가 없습니다.");
        if (registration.status !== "pending") fail("이미 처리된 신고서입니다.");
        tx.delete(ref);
    },

    // 승인하면 대표들이 사업권 값을 나눠 내고 기업이 만들어진다. 반려하면 돈은 나가지 않는다.
    async reviewRegistration(tx, env, data) {
        teacherOnly(env);
        const uid = idText(data.applicantUid, "신고서");
        const ref = classPath(env.classId, `companyRegistrations/${uid}`);
        const registration = await readDoc(tx, ref, "신고서가 없습니다.");
        if (registration.status !== "pending") fail("이미 처리된 신고서입니다.");
        if (data.approve !== true) {
            tx.update(ref, { status: "rejected", rejectReason: text(data.reason, 300) });
            return;
        }
        const settingsRef = classPath(env.classId, "companySettings/default");
        const [companies, settingsSnap, ...owners] = await Promise.all([
            tx.get(classCol(env.classId, "companies")),
            tx.get(settingsRef),
            ...registration.ownerUids.map((ownerUid) =>
                readDoc(tx, studentRef(env.classId, ownerUid), "대표 학생을 찾을 수 없습니다.")),
        ]);
        if (findActiveOwner(list(companies), registration.ownerUids)) fail("이미 다른 기업의 대표인 학생이 있습니다.");
        const settings = readSettings(settingsSnap.exists ? settingsSnap.data() : {}, []);
        const bizType = settings.bizTypes.find((type) => type.id === registration.bizTypeId);
        if (!bizType) fail("신고서의 업종이 없어졌습니다. 반려해 주세요.");
        // 대표끼리 똑같이 나누고, 남는 돈은 신고서를 낸 대표가 낸다.
        const price = Number(bizType.licensePrice) || 0;
        const share = Math.floor(price / owners.length);
        const costs = owners.map((_, index) => (index === 0 ? price - share * (owners.length - 1) : share));
        const poor = owners.findIndex((owner, index) => cashOf(owner) < costs[index]);
        if (poor >= 0) fail(`${registration.ownerNames[poor]} 학생의 돈이 부족합니다. (사업권 ${costs[poor].toLocaleString()})`);
        const issuedDateKey = getKstDayKey(new Date());
        const sequence = Number(settings.nextRegNumber) || 1;
        const certificate = {
            regNumber: `${issuedDateKey.slice(0, 4)}-${settings.regCode || "404"}-${String(sequence).padStart(4, "0")}`,
            issuedDateKey,
            issuerName: settings.issuerName || "",
        };
        tx.set(settingsRef, { nextRegNumber: sequence + 1 }, { merge: true });
        registration.ownerUids.forEach((ownerUid, index) => {
            if (costs[index] > 0) moveCash(tx, env, ownerUid, -costs[index], `'${registration.name}' 사업권 구매`);
        });
        if (price > 0) {
            collectTreasury(tx, env, price, "company_license", `'${registration.name}' 사업권`);
        }
        tx.set(classCol(env.classId, "companies").doc(), {
            ...certificate,
            corporate: registration.corporate !== false,
            name: registration.name,
            bizTypeId: bizType.id,
            bizType: bizType.name,
            positions: bizType.positions.map((row) => ({ ...row, hiring: false })),
            description: registration.description,
            location: registration.location,
            openDate: registration.openDate,
            ownerUids: registration.ownerUids,
            ownerNames: registration.ownerNames,
            balance: 0,
            status: "active",
            createdAt: FieldValue.serverTimestamp(),
        });
        tx.update(ref, { status: "approved" });
    },

    async closeCompany(tx, env, data) {
        teacherOnly(env);
        const { ref, company } = await readCompany(tx, env, data.companyId);
        const contracts = await readContracts(tx, env.classId, company.id);
        const applications = list(await tx.get(
            classCol(env.classId, "companyApplications").where("companyId", "==", company.id)));
        const ownerSnaps = await Promise.all(company.ownerUids.map((uid) => tx.get(studentRef(env.classId, uid))));
        const unpaid = contracts.reduce((sum, contract) =>
            sum + getWageStatus(contract).overdueWeeks * contract.weeklyWage, 0);
        if (unpaid > 0 && data.force !== true) fail(`밀린 임금이 ${unpaid.toLocaleString()} 있습니다.`);
        const balance = Number(company.balance) || 0;
        const owners = company.ownerUids.filter((uid, index) => ownerSnaps[index].exists);
        if (balance > 0 && owners.length) {
            // 남은 돈은 대표끼리 똑같이 나누고, 나누어떨어지지 않는 돈은 첫 대표에게 준다.
            const share = Math.floor(balance / owners.length);
            owners.forEach((uid, index) => {
                const amount = index === 0 ? balance - share * (owners.length - 1) : share;
                if (amount > 0) moveCash(tx, env, uid, amount, `'${company.name}' 폐업 정산`);
            });
            writeLedger(tx, env.classId, null, {
                companyId: company.id, type: "close", amount: -balance, memo: "폐업 정산 (대표에게 나눔)",
            });
        }
        contracts.filter((contract) => ["offered", "active"].includes(contract.status)).forEach((contract) => {
            tx.update(classPath(env.classId, `companyContracts/${contract.id}`), {
                status: contract.status === "active" ? "ended" : "declined",
                endDateKey: getKstDayKey(new Date()),
                updatedAt: FieldValue.serverTimestamp(),
            });
        });
        applications.filter((application) => application.status === "pending").forEach((application) => {
            tx.update(classPath(env.classId, `companyApplications/${application.id}`), { status: "rejected" });
        });
        tx.update(ref, { status: "closed", balance: 0, updatedAt: FieldValue.serverTimestamp() });
    },

    async updatePosting(tx, env, data) {
        const { ref, company } = await readCompany(tx, env, data.companyId, { ownerOnly: true });
        const changes = Array.isArray(data.positions) ? data.positions : [];
        const positions = company.positions.map((row, index) => ({
            ...row,
            wage: wholeNumber(changes[index]?.wage ?? row.wage, "주급"),
            hiring: changes[index] ? changes[index].hiring === true : row.hiring,
        }));
        tx.update(ref, { positions, updatedAt: FieldValue.serverTimestamp() });
    },

    async deposit(tx, env, data) {
        studentOnly(env);
        const amount = wholeNumber(data.amount, "금액");
        const request = await readRequest(tx, env, data);
        if (request.done) return;
        const { ref, company } = await readCompany(tx, env, data.companyId, { ownerOnly: true });
        const student = await readDoc(tx, studentRef(env.classId, env.uid), "학생 정보를 찾을 수 없습니다.");
        if (cashOf(student) < amount) fail("돈이 부족합니다.");
        moveCash(tx, env, env.uid, -amount, `'${company.name}' 회사 통장에 입금`);
        tx.update(ref, { balance: FieldValue.increment(amount) });
        writeLedger(tx, env.classId, request.ref, {
            companyId: company.id, type: "deposit", amount, memo: `${student.name || "대표"} 입금`,
        });
    },

    async withdraw(tx, env, data) {
        studentOnly(env);
        const amount = wholeNumber(data.amount, "금액");
        const request = await readRequest(tx, env, data);
        if (request.done) return;
        const { ref, company } = await readCompany(tx, env, data.companyId, { ownerOnly: true });
        const contracts = await readContracts(tx, env.classId, company.id);
        if (contracts.some((contract) => getWageStatus(contract).overdueWeeks > 0)) {
            fail("밀린 임금을 먼저 지급해야 돈을 꺼낼 수 있습니다.");
        }
        if ((Number(company.balance) || 0) < amount) fail("회사 통장에 돈이 부족합니다.");
        const owner = company.ownerNames[company.ownerUids.indexOf(env.uid)] || "대표";
        moveCash(tx, env, env.uid, amount, `'${company.name}' 회사 통장에서 출금`);
        tx.update(ref, { balance: FieldValue.increment(-amount) });
        writeLedger(tx, env.classId, request.ref, {
            companyId: company.id, type: "withdraw", amount: -amount, memo: `${owner} 출금`,
        });
    },

    async payCompany(tx, env, data) {
        studentOnly(env);
        const amount = wholeNumber(data.amount, "금액");
        const memo = requiredText(data.memo, "무엇을 샀는지", 100);
        const request = await readRequest(tx, env, data);
        if (request.done) return;
        const { ref, company } = await readCompany(tx, env, data.companyId);
        if (isOwner(company, env.uid)) fail("내 회사에는 입금 기능을 사용해 주세요.");
        const student = await readDoc(tx, studentRef(env.classId, env.uid), "학생 정보를 찾을 수 없습니다.");
        if (cashOf(student) < amount) fail("돈이 부족합니다.");
        moveCash(tx, env, env.uid, -amount, `'${company.name}'에 결제: ${memo}`);
        tx.update(ref, { balance: FieldValue.increment(amount) });
        writeLedger(tx, env.classId, request.ref, {
            companyId: company.id, type: "sale", amount, memo: `${student.name || "학생"}: ${memo}`,
        });
    },

    async apply(tx, env, data) {
        studentOnly(env);
        const message = requiredText(data.message, "지원 내용", 1000);
        const { company } = await readCompany(tx, env, data.companyId);
        if (isOwner(company, env.uid)) fail("내 회사에는 지원할 수 없습니다.");
        const positionIndex = wholeNumber(data.positionIndex, "역할", { min: 0, max: company.positions.length - 1 });
        const position = company.positions[positionIndex];
        if (!position.hiring) fail("지금은 뽑지 않는 자리입니다.");
        const ref = classPath(env.classId, `companyApplications/${company.id}_${env.uid}_${positionIndex}`);
        const [student, contracts] = await Promise.all([
            readDoc(tx, studentRef(env.classId, env.uid), "학생 정보를 찾을 수 없습니다."),
            readContracts(tx, env.classId, company.id),
        ]);
        if (isPositionTaken(contracts, position.name)) fail("이미 다른 직원이 있는 자리입니다.");
        tx.set(ref, {
            companyId: company.id,
            companyName: company.name,
            positionName: position.name,
            positionIndex,
            studentUid: env.uid,
            studentName: student.name || "학생",
            message,
            status: "pending",
            createdAt: FieldValue.serverTimestamp(),
        });
    },

    async cancelApplication(tx, env, data) {
        const ref = classPath(env.classId, `companyApplications/${idText(data.applicationId, "지원서")}`);
        const application = await readDoc(tx, ref, "지원서를 찾을 수 없습니다.");
        if (application.studentUid !== env.uid) fail("내 지원서만 취소할 수 있습니다.", "permission-denied");
        if (application.status !== "pending") fail("이미 처리된 지원서입니다.");
        tx.delete(ref);
    },

    async rejectApplication(tx, env, data) {
        const ref = classPath(env.classId, `companyApplications/${idText(data.applicationId, "지원서")}`);
        const application = await readDoc(tx, ref, "지원서를 찾을 수 없습니다.");
        await readCompany(tx, env, application.companyId, { ownerOnly: true });
        if (application.status !== "pending") fail("이미 처리된 지원서입니다.");
        tx.update(ref, { status: "rejected" });
    },

    // 합격 = 대표가 서명한 근로계약서를 보내는 것. 근로자가 서명해야 계약이 시작된다.
    async offerContract(tx, env, data) {
        assertSigned(data.confirmationText);
        const duties = requiredText(data.duties, "하는 일", 1000);
        const weeklyWage = wholeNumber(data.weeklyWage, "주급");
        const weeks = wholeNumber(data.weeks, "계약 기간(주)", { max: MAX_CONTRACT_WEEKS });
        const applicationRef = classPath(env.classId, `companyApplications/${idText(data.applicationId, "지원서")}`);
        const application = await readDoc(tx, applicationRef, "지원서를 찾을 수 없습니다.");
        const { company } = await readCompany(tx, env, application.companyId, { ownerOnly: true });
        if (!isOwner(company, env.uid)) fail("계약서는 대표만 쓸 수 있습니다.", "permission-denied");
        if (application.status !== "pending") fail("이미 처리된 지원서입니다.");
        if (isPositionTaken(await readContracts(tx, env.classId, company.id), application.positionName)) {
            fail("이미 다른 직원이 있는 자리입니다.");
        }
        tx.set(classCol(env.classId, "companyContracts").doc(), {
            companyId: company.id,
            companyName: company.name,
            ownerUids: company.ownerUids,
            signerName: company.ownerNames[company.ownerUids.indexOf(env.uid)],
            workerUid: application.studentUid,
            workerName: application.studentName,
            positionName: application.positionName,
            duties,
            weeklyWage,
            weeks,
            paidWeeks: 0,
            status: "offered",
            createdAt: FieldValue.serverTimestamp(),
        });
        tx.update(applicationRef, { status: "accepted" });
    },

    async answerContract(tx, env, data) {
        const accept = data.accept === true;
        if (accept) assertSigned(data.confirmationText);
        const ref = classPath(env.classId, `companyContracts/${idText(data.contractId, "계약")}`);
        const contract = await readDoc(tx, ref, "계약서를 찾을 수 없습니다.");
        if (contract.workerUid !== env.uid) fail("내 계약서만 서명할 수 있습니다.", "permission-denied");
        if (contract.status !== "offered") fail("이미 처리된 계약서입니다.");
        await readCompany(tx, env, contract.companyId);
        tx.update(ref, {
            status: accept ? "active" : "declined",
            ...(accept ? { startWeekKey: getFirstWeekStart(getKstDayKey(new Date())) } : {}),
            updatedAt: FieldValue.serverTimestamp(),
        });
    },

    async endContract(tx, env, data) {
        const ref = classPath(env.classId, `companyContracts/${idText(data.contractId, "계약")}`);
        const contract = await readDoc(tx, ref, "계약서를 찾을 수 없습니다.");
        if (!env.isTeacher && ![...(contract.ownerUids || []), contract.workerUid].includes(env.uid)) {
            fail("계약 당사자만 끝낼 수 있습니다.", "permission-denied");
        }
        if (!["offered", "active"].includes(contract.status)) fail("이미 끝난 계약입니다.");
        tx.update(ref, {
            status: contract.status === "active" ? "ended" : "declined",
            endDateKey: getKstDayKey(new Date()),
            updatedAt: FieldValue.serverTimestamp(),
        });
    },

    // 감사: 감사 담당 학생이 점검표를 내면 교사가 확인해서 보조금을 준다. 기업당 한 주에 한 번.
    async submitAudit(tx, env, data) {
        const settingsSnap = await tx.get(classPath(env.classId, "companySettings/default"));
        const settings = readSettings(settingsSnap.exists ? settingsSnap.data() : {}, []);
        if (!env.isTeacher && !settings.auditorUids.includes(env.uid)) fail("감사 담당만 할 수 있습니다.", "permission-denied");
        const grade = GRADES.includes(data.grade) ? data.grade : fail("감사 결과를 골라 주세요.", "invalid-argument");
        const { company } = await readCompany(tx, env, data.companyId);
        if (isOwner(company, env.uid)) fail("내 회사는 감사할 수 없습니다.");
        const weekStartKey = getSchoolWeekStart(getKstDayKey(new Date()));
        const ref = classPath(env.classId, `companyAudits/${company.id}_${weekStartKey}`);
        if ((await tx.get(ref)).exists) fail("이번 주 감사는 이미 했습니다.");
        const auditor = env.isTeacher ? null :
            await readDoc(tx, studentRef(env.classId, env.uid), "학생 정보를 찾을 수 없습니다.");
        const checked = Array.isArray(data.checked) ? data.checked : [];
        tx.set(ref, {
            companyId: company.id,
            companyName: company.name,
            weekStartKey,
            auditorUid: env.uid,
            auditorName: auditor?.name || "선생님",
            results: settings.auditItems.map((item) => ({ item, ok: checked.includes(item) })),
            memo: text(data.memo, 500),
            grade,
            status: "submitted",
            createdAt: FieldValue.serverTimestamp(),
        });
    },

    async reviewAudit(tx, env, data) {
        teacherOnly(env);
        const ref = classPath(env.classId, `companyAudits/${idText(data.auditId, "감사")}`);
        const audit = await readDoc(tx, ref, "감사 결과가 없습니다.");
        if (audit.status !== "submitted") fail("이미 처리된 감사입니다.");
        // 다시 감사하게 하려면 지운다.
        if (data.approve !== true) {
            tx.delete(ref);
            return;
        }
        const grade = GRADES.includes(data.grade) ? data.grade : audit.grade;
        const { ref: companyRef, company } = await readCompany(tx, env, audit.companyId);
        const [settingsSnap, auditorSnap] = await Promise.all([
            tx.get(classPath(env.classId, "companySettings/default")),
            tx.get(studentRef(env.classId, audit.auditorUid)),
        ]);
        const settings = readSettings(settingsSnap.exists ? settingsSnap.data() : {}, []);
        const bizType = settings.bizTypes.find((type) => type.id === company.bizTypeId);
        const subsidy = Number(bizType?.rewards?.[grade]) || 0;
        const fee = auditorSnap.exists && auditorSnap.data().role !== "teacher" ? settings.auditFee : 0;
        const label = `'${company.name}' ${GRADE_LABELS[grade]}`;

        if (fee > 0) moveCash(tx, env, audit.auditorUid, fee, `'${company.name}' 감사 수당`);
        if (subsidy > 0) {
            tx.update(companyRef, { balance: FieldValue.increment(subsidy) });
            writeLedger(tx, env.classId, null, {
                companyId: company.id, type: "subsidy", amount: subsidy, memo: `정부 보조금 (${GRADE_LABELS[grade]})`,
            });
        }
        if (subsidy + fee > 0) {
            stageTaxExpense(tx, env.classId, {
                amount: subsidy + fee,
                description: `${label} 보조금·감사 수당`,
                expenseType: "company_subsidy",
            }, env.uid, { skipFeatureGate: true });
        }
        tx.update(ref, { status: "paid", grade, subsidy, fee, updatedAt: FieldValue.serverTimestamp() });
    },

    async fineCompany(tx, env, data) {
        teacherOnly(env);
        const amount = wholeNumber(data.amount, "벌금");
        const reason = requiredText(data.reason, "벌금 이유", 100);
        const request = await readRequest(tx, env, data);
        if (request.done) return;
        const { ref, company } = await readCompany(tx, env, data.companyId);
        if ((Number(company.balance) || 0) < amount) fail("회사 통장에 벌금만큼 돈이 없습니다.");
        tx.update(ref, { balance: FieldValue.increment(-amount) });
        writeLedger(tx, env.classId, request.ref, {
            companyId: company.id, type: "fine", amount: -amount, memo: `벌금: ${reason}`,
        });
        collectTreasury(tx, env, amount, "company_fine", `'${company.name}' 벌금: ${reason}`);
    },

    async payWage(tx, env, data) {
        studentOnly(env);
        const ref = classPath(env.classId, `companyContracts/${idText(data.contractId, "계약")}`);
        const contract = await readDoc(tx, ref, "계약서를 찾을 수 없습니다.");
        const { ref: companyRef, company } = await readCompany(tx, env, contract.companyId, { ownerOnly: true });
        // 화면에서 본 지급 횟수와 다르면 이미 처리된 요청이다(두 번 누르기 방지).
        if (Number(data.paidWeeks) !== Number(contract.paidWeeks)) fail("이미 지급했습니다. 새로고침해 주세요.");
        if (getWageStatus(contract).payableWeeks < 1) fail("지금 지급할 임금이 없습니다.");
        await readDoc(tx, studentRef(env.classId, contract.workerUid), "근로자 정보를 찾을 수 없습니다.");
        const wage = Number(contract.weeklyWage);
        if ((Number(company.balance) || 0) < wage) fail("회사 통장에 돈이 부족합니다.");
        const week = Number(contract.paidWeeks) + 1;
        moveCash(tx, env, contract.workerUid, wage, `'${company.name}' ${week}주차 임금`);
        tx.update(companyRef, { balance: FieldValue.increment(-wage) });
        tx.update(ref, { paidWeeks: week, updatedAt: FieldValue.serverTimestamp() });
        writeLedger(tx, env.classId, null, {
            companyId: company.id, type: "wage", amount: -wage, memo: `${contract.workerName} ${week}주차 임금`,
        });
    },
};

exports.companyAction = onCall(OPTS, async (request) => {
    const caller = await getCaller(request);
    const data = request.data || {};
    if (!Object.prototype.hasOwnProperty.call(ACTIONS, data.action)) {
        fail("알 수 없는 요청입니다.", "invalid-argument");
    }
    const [classSnap, config] = await Promise.all([db.doc(`classes/${caller.classId}`).get(), getGlobalConfig()]);
    const classData = classSnap.exists ? classSnap.data() : {};
    const env = {
        ...caller,
        currencyUnit: classData.currencyUnit || "코인",
        logContext: { config, planType: classData.planType || "FREE", serviceName: "jobBoard" },
    };
    await db.runTransaction((tx) => ACTIONS[data.action](tx, env, data));
    return { success: true };
});

exports.__private = { getWageStatus };
