import { ValidationError } from "@/lib/errors";

const MONEY_RE = /^(\d+)(?:\.(\d{1,2}))?$/;

/**
 * Decimal-safe monetary arithmetic backed strictly by integer minor units (`BigInt` cents/paise).
 * Zero IEEE-754 floating-point math is used anywhere in financial calculations.
 */
export function parseMoneyToMinorUnits(value: string): bigint {
  const trimmed = value.trim();
  const match = MONEY_RE.exec(trimmed);
  if (!match) {
    throw new ValidationError(
      `Invalid monetary amount "${value}". Expected a non-negative decimal with at most 2 decimal places.`,
    );
  }
  const whole = BigInt(match[1]!);
  const fracRaw = match[2] ?? "";
  const frac = BigInt(fracRaw.padEnd(2, "0"));
  return whole * 100n + frac;
}

/** Formats non-negative minor units (`BigInt`) as a fixed 2-decimal string (e.g. `"1250.50"`). */
export function formatMinorUnits(minor: bigint): string {
  if (minor < 0n) {
    throw new ValidationError("Negative monetary balance is not permitted.");
  }
  const whole = minor / 100n;
  const frac = minor % 100n;
  return `${whole.toString()}.${frac.toString().padStart(2, "0")}`;
}

export function addMoney(a: string, b: string): string {
  return formatMinorUnits(parseMoneyToMinorUnits(a) + parseMoneyToMinorUnits(b));
}

export function subtractMoney(a: string, b: string): string {
  const diff = parseMoneyToMinorUnits(a) - parseMoneyToMinorUnits(b);
  if (diff < 0n) {
    throw new ValidationError("Payment subtraction would result in a negative amount.");
  }
  return formatMinorUnits(diff);
}

export function sumMoney(values: readonly string[]): string {
  let acc = 0n;
  for (const v of values) {
    acc += parseMoneyToMinorUnits(v);
  }
  return formatMinorUnits(acc);
}

export function compareMoney(a: string, b: string): -1 | 0 | 1 {
  const am = parseMoneyToMinorUnits(a);
  const bm = parseMoneyToMinorUnits(b);
  if (am < bm) return -1;
  if (am > bm) return 1;
  return 0;
}

export function isPositiveMoney(value: string): boolean {
  return parseMoneyToMinorUnits(value) > 0n;
}
