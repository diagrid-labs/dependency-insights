// Fixed colour slots: a name's slot depends only on its position in a fixed order,
// never on which other names are present, so colour follows the entity.
export const DAPR_FAMILIES = ["Dapr .NET", "Dapr Python", "Dapr Agents", "Dapr Java", "Dapr Spring", "Dapr Go", "Dapr JS", "Dapr Rust"];
export const DIAGRID_FAMILIES = ["Diagrid .NET", "Diagrid Python", "Diagrid Java", "Diagrid Go", "Diagrid JS", "Diagrid Rust"];
export const ECOSYSTEM_ORDER = ["nuget", "pypi", "npm", "maven", "golang", "cargo", "githubactions"];

const SLOTS = 8;

// 1-based slot of `name` in `order`, or null when absent or past the eighth slot.
export function slotFor(name, order) {
  const i = order.indexOf(name);
  return i < 0 || i >= SLOTS ? null : i + 1;
}

export function colourVar(slot) {
  return slot == null ? "var(--other)" : `var(--slot-${slot})`;
}
