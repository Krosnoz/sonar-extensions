// Copied from Sonar's tools/debt-totals.ts: totals and rose. The measures that must not rise are the setting
// `debtMeasures` (../../engine/settings.ts) in place of the list GUARDED; without it, every measure of main's report.
// The totals of the debt report (docs/debt.md), as ./debt.ts writes them and as the merge queue (./queue/checks.ts) and
// `bun tools/debt.ts --against <ref>` (./debt-against.ts) read them back: the names of the measures that must not rise,
// the row of a total, its reading and the comparison of two reports. Written and read here, so that a measure renamed in
// the report stays guarded, and the queue and the pull requests' CI guard the same way.

// The totals of a debt report, by measure. A measure of two counts is their sum.
export function totals(report: string): Map<string, number> {
	return new Map([...report.matchAll(/^\| ([^|`]+?) \| (\d+)(?:, (\d+))? \|$/gm)].map((match) => [match[1] ?? "", Number(match[2]) + Number(match[3] ?? 0)]));
}

// The measures that rose from one report to the other, among `measures` (every measure of `before` without them). A
// measure the first report does not have yet, new, is not compared.
export function rose(before: string, after: string, measures?: readonly string[]): string[] {
	const [was, is] = [totals(before), totals(after)];
	return (measures ?? [...was.keys()])
		.filter((measure) => was.has(measure) && (is.get(measure) ?? 0) > (was.get(measure) ?? 0))
		.map((measure) => `${measure}: ${was.get(measure) ?? 0} → ${is.get(measure) ?? 0}`);
}
