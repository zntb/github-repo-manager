/** Compares every field in the form, including fields the baseline does not know yet. */
export function draftChanged(baseline: Record<string, string>, fields: FormData) {
  for (const [key, value] of fields) {
    if ((baseline[key] ?? "") !== String(value)) return true;
  }
  for (const [key, value] of Object.entries(baseline)) {
    if (value !== "" && !fields.has(key)) return true;
  }
  return false;
}

/** Takes the values a saved or reset form now shows, so later edits compare against them. */
export function draftBaseline(fields: FormData) {
  return Object.fromEntries([...fields].map(([key, value]) => [key, String(value)]));
}
