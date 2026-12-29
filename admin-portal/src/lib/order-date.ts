const DHAKA_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Dhaka',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Returns a Dhaka-time 'YYYY-MM-DD' key, or null when no date can be trusted. */
export function getOrderDateKey(
  dateValue?: string | Date | null,
  orderId?: string,
): string | null {
  if (dateValue) {
    const parsed = new Date(dateValue);
    if (!Number.isNaN(parsed.getTime())) {
      return DHAKA_DATE_FORMATTER.format(parsed);
    }
    const dateOnly = String(dateValue).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (dateOnly) return `${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}`;
  }

  // Legacy orders may only have a time string; fall back to ID prefix (SYV-YYYYMMDD-... or SYV-YYYYMM-...)
  const idMatch = orderId?.match(/SYV-(\d{4})(\d{2})(\d{2})?-/i);
  if (idMatch) return `${idMatch[1]}-${idMatch[2]}-${idMatch[3] || '01'}`;
  return null;
}

export function getDhakaTodayKey(): string {
  return DHAKA_DATE_FORMATTER.format(new Date());
}
