/**
 * What an Operator has to fix in a phone before it can receive a notice.
 * validatePhone decides whether it is valid; this only words the reason.
 * Pure and client-safe.
 */
import { isValidAreaCode, validatePhone } from "@/lib/phone-validator";

type Check = [applies: (digits: string) => boolean, issue: string];

/** The first that applies wins. `digits` is the number without 0 or 55 in front. */
const CHECKS: Check[] = [
  [(digits) => digits.length === 0, "sem telefone"],
  [(digits) => digits.length < 8, "faltam dígitos"],
  [(digits) => digits.length < 10, "falta o DDD"],
  [(digits) => digits.length > 11, "dígitos demais"],
  [(digits) => !isValidAreaCode(digits.slice(0, 2)), "esse DDD não existe"],
  [(digits) => digits.length === 10 && /^..[2-5]/.test(digits), "é telefone fixo, use um celular"],
  [(digits) => digits[2] !== "9" || digits.length === 10, "falta o 9 depois do DDD"],
];

function nationalDigits(phone: string): string {
  const digits = phone.replace(/\D/g, "").replace(/^0+/, "");
  return digits.length > 11 && digits.startsWith("55") ? digits.slice(2) : digits;
}

/** Null when the phone is fine. */
export function phoneIssue(phone: string): string | null {
  if (validatePhone(phone).isValid) return null;
  const digits = nationalDigits(phone);
  return CHECKS.find(([applies]) => applies(digits))?.[1] ?? "número improvável, confira";
}
