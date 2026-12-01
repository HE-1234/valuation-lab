// Compatibility for archived annual drafts that explicitly separate operating cash.
export function operatingCashPolicy(draft) {
  const policy = draft?.operatingCashFunding;
  return Number.isFinite(policy?.ratio) && policy.ratio >= 0 ? policy : undefined;
}

export function operatingCashReserve(draft) {
  const policy = operatingCashPolicy(draft);
  return policy ? policy.ratio * draft.annual[0].revenue : 0;
}

export function operatingCashChange(draft, index, rows = draft.annual) {
  const policy = operatingCashPolicy(draft);
  if (!policy) return 0;
  const revenue = row => typeof row === 'number' ? row : row?.revenue;
  const current = revenue(rows[index]);
  const next = index + 1 < rows.length ? revenue(rows[index + 1]) : current * (1 + draft.terminal.growth);
  return policy.ratio * (next - current);
}
