// Fixed colour slots: a name's slot depends only on its position in a fixed order,
// never on which other names are present, so colour follows the entity.
export const DAPR_FAMILIES = ["Dapr .NET", "Dapr Python", "Dapr Agents", "Dapr Java", "Dapr Spring", "Dapr Go", "Dapr JS", "Dapr Rust"];
export const ECOSYSTEM_ORDER = ["nuget", "pypi", "npm", "maven", "golang", "cargo", "githubactions"];
// Slots 1 and 2 match the Dapr and Diagrid category colours, so ecosystems skip them. Dapr families
// may use slot 1 (they only appear beside Dapr), never slot 2.
export const ECOSYSTEM_SLOTS = [3, 4, 5, 6, 7, 8];
export const DAPR_FAMILY_SLOTS = [1, 3, 4, 5, 6, 7, 8];

const SLOTS = 8;

// 1-based slot of `name` in `order`, or null when absent or past the eighth slot.
// With `slots`, position i gets slots[i] instead, and null past the end of the list.
export function slotFor(name, order, slots = null) {
  const i = order.indexOf(name);
  if (i < 0) return null;
  if (slots) return i < slots.length ? slots[i] : null;
  return i >= SLOTS ? null : i + 1;
}

export function colourVar(slot) {
  return slot == null ? "var(--other)" : `var(--slot-${slot})`;
}
