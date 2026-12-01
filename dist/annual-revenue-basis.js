// Closed-period revenue can inform fiscal growth without entering forecast cash flow.
export function openingStubRevenue(draft, index) {
  const amount = draft?.annual?.[index]?.openingStubRevenue ?? (index === 0 ? draft?.openingStub?.actualRevenue : null);
  return Number.isFinite(amount) ? amount : 0;
}

export function fullFiscalRevenue(draft, row, index) {
  return row?.revenue + openingStubRevenue(draft, index);
}

export function priorFiscalRevenue(draft, index) {
  return index ? fullFiscalRevenue(draft, draft?.annual?.[index - 1], index - 1) : draft?.anchor?.revenue;
}
