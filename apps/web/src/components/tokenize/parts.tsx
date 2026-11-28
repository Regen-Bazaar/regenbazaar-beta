"use client";

import { useEffect, useState, type ReactNode } from "react";
import { ACTION_WEIGHTS_V02, actionLabel, type ImpactDomain } from "@rb/impact-engine";
import { Icon, type IconName } from "../ui/Icon";
import { STEPS, num } from "../../lib/tokenize/form";

export const DOMAIN_ICON: Record<ImpactDomain, IconName> = {
  environment: "sprout",
  animal_welfare: "paw",
  education: "cap",
  poverty: "wallet",
  social: "users",
  health: "heart",
};

const ACTION_ICON: [RegExp, IconName][] = [
  [/mangrove/, "sprout"],
  [/tree/, "tree"],
  [/coral/, "reef"],
  [/recycl/, "refresh"],
  [/waste|plastic/, "bag"],
  [/hectare/, "grass"],
  [/water/, "drop"],
  [/animal|wildlife/, "paw"],
  [/book/, "book"],
  [/meal/, "cup"],
];

export function actionIcon(actionType: string): IconName {
  for (const [re, icon] of ACTION_ICON) if (re.test(actionType)) return icon;
  const d = ACTION_WEIGHTS_V02[actionType]?.domain;
  return d ? DOMAIN_ICON[d] : "list";
}

const MEASURE = /^(kg|g|t|ton|tons|tonnes|l|liters|litres|kwh|ha|m2|m²|km)$/i;

/** Short words for a number tile: "mangroves planted", "kg waste collected". */
export function actionNoun(actionType: string, unit: string): string {
  const label = actionLabel(actionType).toLowerCase();
  return MEASURE.test(unit.trim()) ? `${unit.trim()} ${label}` : label;
}

const regionNames = typeof Intl !== "undefined" && "DisplayNames" in Intl ? new Intl.DisplayNames(["en"], { type: "region" }) : null;

export function countryName(code: string): string {
  if (!code) return "";
  try {
    return regionNames?.of(code) ?? code;
  } catch {
    return code;
  }
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "March 2026" style period from two ISO dates, written without a time zone shift. */
export function periodText(from: string, to: string): string {
  const p = (s: string) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    return m ? { y: m[1], mo: MONTHS[Number(m[2]) - 1] ?? "", d: String(Number(m[3])) } : null;
  };
  const a = p(from);
  const b = p(to);
  if (a && b) {
    if (a.y === b.y && a.mo === b.mo) return `${a.d} to ${b.d} ${b.mo} ${b.y}`;
    return `${a.d} ${a.mo}${a.y === b.y ? "" : ` ${a.y}`} to ${b.d} ${b.mo} ${b.y}`;
  }
  const one = a ?? b;
  return one ? `${a ? "from" : "until"} ${one.d} ${one.mo} ${one.y}` : "";
}

export function Stepper({ step, saved }: { step: number; saved?: string }) {
  return (
    <div className="tk-stepper">
      <div className="tk-segs" aria-hidden="true">
        {STEPS.map((s, i) => (
          <i key={s} className={i < step ? "on" : i === step ? "now" : ""} />
        ))}
      </div>
      <div className="tk-cap">
        <h2 className="contents">
          <b aria-current="step">{STEPS[step]}</b>
        </h2>
        <span>
          Step {step + 1} of {STEPS.length}
        </span>
      </div>
      {saved && (
        <span className="tk-saved" role="status">
          <Icon name="check" />
          {saved}
        </span>
      )}
    </div>
  );
}

export function Hint({ icon = "check", children }: { icon?: IconName; children: ReactNode }) {
  return (
    <p className="hint">
      <Icon name={icon} />
      <span>{children}</span>
    </p>
  );
}

/** Label, control, then the error or the hint. The control gets `id`, and `aria-invalid` from the caller. */
export function Field({
  id,
  label,
  error,
  hint,
  hintIcon,
  icon,
  children,
}: {
  id: string;
  label: ReactNode;
  error?: string;
  hint?: ReactNode;
  hintIcon?: IconName;
  icon?: IconName;
  children: ReactNode;
}) {
  return (
    <div className="tk-fld">
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      {icon ? (
        <div className="tk-inp">
          <Icon name={icon} />
          {children}
        </div>
      ) : (
        children
      )}
      {error && (
        <p className="errtxt" id={`${id}-err`} role="alert">
          <Icon name="alert" />
          <span>{error}</span>
        </p>
      )}
      {!error && hint && <Hint icon={hintIcon}>{hint}</Hint>}
    </div>
  );
}

/** Props every checked control shares. */
export function invalid(id: string, error?: string) {
  return error ? { "aria-invalid": true as const, "aria-describedby": `${id}-err` } : {};
}

// Numeric field that keeps the typed text, so "0." or "1," survive until the next digit (a controlled input
// bound to the parsed number drops the decimal point: "0.6" became 6).
export function DecimalInput({
  id,
  value,
  onChange,
  placeholder,
  error,
}: {
  id: string;
  value: number | undefined;
  onChange: (v: number | undefined) => void;
  placeholder?: string;
  error?: string;
}) {
  const [text, setText] = useState(value === undefined ? "" : String(value));
  useEffect(() => {
    if (num(text) !== value) setText(value === undefined ? "" : String(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <input
      id={id}
      inputMode="decimal"
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        onChange(num(e.target.value));
      }}
      placeholder={placeholder}
      className="field"
      {...invalid(id, error)}
    />
  );
}

export function Kv({ icon, label, sub, value }: { icon: IconName; label: ReactNode; sub?: ReactNode; value: ReactNode }) {
  return (
    <div className="tk-kv">
      <Icon name={icon} />
      <span>
        {label}
        {sub && <span className="tk-label">{sub}</span>}
      </span>
      <span className="v">{value}</span>
    </div>
  );
}
