// 학급에서 쓰던 종이 사업자등록증 모양 그대로 새 창에 그려서 인쇄한다.
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => (
  { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]
));

const koreanDate = (dateKey) => {
  const [year, month, day] = String(dateKey || "").split("-").map(Number);
  return year && month && day ? `${year}년 ${month}월 ${day}일` : String(dateKey || "");
};

export const buildCertificateHtml = (company) => `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><title>사업자등록증 ${escapeHtml(company.name)}</title>
<style>
  @page { size: A4; margin: 0; }
  body { margin: 0; font-family: "Batang", "Nanum Myeongjo", serif; color: #000; }
  main { box-sizing: border-box; width: 210mm; min-height: 297mm; padding: 32mm 30mm; }
  h1 { text-align: center; font-size: 34pt; letter-spacing: 0.4em; margin: 0; }
  .kind { text-align: center; font-size: 18pt; font-weight: bold; margin: 8mm 0 14mm; }
  .number { text-align: center; font-size: 18pt; margin-bottom: 16mm; }
  p { font-size: 14pt; line-height: 1.7; margin: 0 0 9mm; }
  .reason { margin-top: 24mm; }
  .date, .issuer { text-align: center; }
  .date { margin-top: 20mm; }
  .issuer { font-size: 18pt; letter-spacing: 0.15em; }
</style></head><body><main>
  <h1>사업자등록증</h1>
  <div class="kind">(${company.corporate === false ? "개인사업자" : "법인사업자"})</div>
  <div class="number">등록번호: ${escapeHtml(company.regNumber)}</div>
  <p>상 호 : ${escapeHtml(company.name)}</p>
  <p>대표자 : ${escapeHtml((company.ownerNames || []).join(", "))}</p>
  <p>개업 연월일 : ${escapeHtml(koreanDate(company.openDate))}</p>
  <p>사업장 소재지 :<br>${escapeHtml(company.location)}</p>
  <p>사업의 종류 : ${escapeHtml(company.bizType)}</p>
  <p class="reason">교부사유 : 신규</p>
  <p class="date">${escapeHtml(koreanDate(company.issuedDateKey))}</p>
  <p class="issuer">${escapeHtml(company.issuerName)} (인)</p>
</main></body></html>`;

export const printCertificate = (company) => {
  const popup = window.open("", "_blank", "width=820,height=1000");
  if (!popup) return false;
  popup.document.write(buildCertificateHtml(company));
  popup.document.close();
  popup.focus();
  popup.print();
  return true;
};
