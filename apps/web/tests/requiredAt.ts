// A missing call, fixture or DOM node must fail the test at the lookup.
export function requiredAt<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) {
    throw new Error(
      `Expected an item at index ${index}, found ${items.length} items`,
    );
  }
  return item;
}
