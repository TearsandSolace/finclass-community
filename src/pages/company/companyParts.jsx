import { useState } from "react";
import { Button, Card } from "../../components/ui";

export const SIGN_TEXT = "확인했습니다";

export const isSigned = (value) => String(value || "").replace(/[\s.]/g, "") === SIGN_TEXT;

export const money = (value, unit) => `${(Number(value) || 0).toLocaleString()}${unit}`;

const inputClass =
  "w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 outline-none focus:border-blue-400";

export const Section = ({ title, description, children }) => (
  <Card className="p-5">
    <h2 className="text-base font-black text-slate-800">{title}</h2>
    {description && <p className="mt-1 text-xs text-slate-500">{description}</p>}
    <div className="mt-4 space-y-3">{children}</div>
  </Card>
);

export const Empty = ({ children }) => <p className="text-sm text-slate-400">{children}</p>;

export const Field = ({ label, multiline, ...props }) => {
  const Input = multiline ? "textarea" : "input";
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-bold text-slate-500">{label}</span>
      <Input className={inputClass} {...(multiline ? { rows: 3 } : {})} {...props} />
    </label>
  );
};

export const Select = ({ label, children, ...props }) => (
  <label className="block">
    <span className="mb-1 block text-xs font-bold text-slate-500">{label}</span>
    <select className={inputClass} {...props}>{children}</select>
  </label>
);

// 작은 입력 폼. 성공하면 입력값을 비운다.
export const MiniForm = ({ fields, initial = {}, submitLabel, onSubmit, busy, signature }) => {
  const [values, setValues] = useState(initial);
  const [sign, setSign] = useState("");
  const set = (key) => (event) => setValues((current) => ({ ...current, [key]: event.target.value }));
  const filled = fields.every((field) => field.optional || String(values[field.key] ?? "").trim());

  const submit = async (event) => {
    event.preventDefault();
    const ok = await onSubmit({ ...values, ...(signature ? { confirmationText: sign } : {}) });
    if (ok) {
      setValues(initial);
      setSign("");
    }
  };

  return (
    <form className="space-y-3" onSubmit={submit}>
      <div className="grid gap-3 sm:grid-cols-2">
        {fields.map(({ key, label, optional, wide, ...props }) => (
          <div key={key} className={wide ? "sm:col-span-2" : ""}>
            <Field label={label} value={values[key] ?? ""} onChange={set(key)} {...props} />
          </div>
        ))}
        {signature && (
          <div className="sm:col-span-2">
            <Field
              label={`서명: "${SIGN_TEXT}"를 입력해 주세요`}
              value={sign}
              placeholder={SIGN_TEXT}
              onChange={(event) => setSign(event.target.value)}
            />
          </div>
        )}
      </div>
      <Button type="submit" disabled={busy || !filled || (signature && !isSigned(sign))}>{submitLabel}</Button>
    </form>
  );
};
