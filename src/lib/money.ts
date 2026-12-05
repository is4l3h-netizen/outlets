/** Money is integer halalas. 1 SAR = 100 halalas. */
export function vatIncluded(totalHalalas: number, rateBp: number): number {
  return Math.round((totalHalalas * rateBp) / (10_000 + rateBp));
}

export function formatSar(halalas: number, locale: "ar" | "en" = "ar"): string {
  const amount = halalas / 100;
  const n = new Intl.NumberFormat(locale === "ar" ? "ar-SA-u-nu-latn" : "en-SA", {
    minimumFractionDigits: halalas % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(amount);
  return locale === "ar" ? `${n} ر.س` : `SAR ${n}`;
}

export const sarToHalalas = (sar: number) => Math.round(sar * 100);
