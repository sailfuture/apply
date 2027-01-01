import type { TranscriptResult } from "@/lib/transcript/rules";
import type { TranscriptPrint } from "@/lib/transcript/store";

export const shortDate = (ms: number) =>
  new Date(ms).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });

/** Credits read 1.0 and 0.5, and 0.25 when they need to. */
export const credits = (n: number) =>
  Math.abs(n * 10 - Math.round(n * 10)) < 1e-9 ? n.toFixed(1) : n.toFixed(2);

export function TranscriptStats({
  result,
  updatedAt,
  prints,
}: {
  result: TranscriptResult;
  updatedAt: number;
  prints: readonly TranscriptPrint[];
}) {
  const stats: [string, string][] = [
    ["Total Credits", credits(result.totalCredits)],
    ["Cumulative GPA", result.cumulativeGpa?.toFixed(2) ?? "—"],
    ["Last Saved", updatedAt ? shortDate(updatedAt) : "Not Yet"],
    [
      "Last Official Copy",
      prints[0] ? shortDate(prints[0].created_at) : "None Yet",
    ],
  ];
  return (
    <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
      {stats.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="mt-0.5 text-lg font-semibold tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
