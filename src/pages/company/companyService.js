import { httpsCallable } from "firebase/functions";
import { functions } from "../../firebase";

const getCompanyHubFn = httpsCallable(functions, "getCompanyHub");
const companyActionFn = httpsCallable(functions, "companyAction");

export const getCompanyHub = async (classId) => (await getCompanyHubFn({ classId })).data;

export const runCompanyAction = async (classId, action, data) =>
  (await companyActionFn({ ...data, classId, action })).data;
