export function formatCompactCount(n: number | null | undefined): string {
  if (n == null) return "—";
  if (n < 1000) return String(n);
  const formatted = new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(n);
  return formatted;
}

export function formatScore(n: number | null | undefined): string {
  if (n == null) return "—";
  return n.toFixed(1);
}

export function initials(name: string | null, username: string): string {
  const source = name?.trim() || username;
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}
