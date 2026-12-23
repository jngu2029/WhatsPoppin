const ADDRESS_FIELDS = ["address", "city", "state", "zip_code"];

// Only the fields that differ from the venue as it was loaded, so saving an old
// draft leaves other people's edits alone. The address is sent whole or not at
// all, so two edits can't combine into an address that doesn't exist.
export function changedFields(
  body: Record<string, unknown>, original: Record<string, unknown>,
): Record<string, unknown> {
  const changed = (key: string) => JSON.stringify(body[key]) !== JSON.stringify(original[key]);
  const addressChanged = ADDRESS_FIELDS.some(changed);
  return Object.fromEntries(Object.entries(body).filter(([key]) =>
    ADDRESS_FIELDS.includes(key) ? addressChanged : changed(key)));
}
