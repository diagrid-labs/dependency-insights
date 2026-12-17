// Fixed colour slots: a name's slot depends only on its position in a fixed order,
// never on which other names are present, so colour follows the entity.
export const DAPR_FAMILIES = ["Dapr .NET", "Dapr Python", "Dapr Agents", "Dapr Java", "Dapr Spring", "Dapr Go", "Dapr JS", "Dapr Rust"];
export const ECOSYSTEM_ORDER = ["nuget", "pypi", "npm", "maven", "golang", "cargo", "githubactions"];
// Ecosystem is the one thing colour encodes. Slot 2 is the Diagrid category colour, so ecosystems skip
// it; slot 1 is the Dapr category colour and nuget takes it. That leaves exactly seven slots for the
// seven ecosystems. A Dapr family has no slot of its own: its colour is its ecosystem's, so the families
// of one language (Dapr Java and Dapr Spring, Dapr Python and Dapr Agents) share one colour.
export const ECOSYSTEM_SLOTS = [1, 3, 4, 5, 6, 7, 8];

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

// The colour of an ecosystem, and so of anything that belongs to one: a package, a Dapr family,
// a Sankey link into a package, a version dot. An unknown ecosystem gets var(--other).
export function ecosystemColour(eco) {
  return colourVar(slotFor(eco, ECOSYSTEM_ORDER, ECOSYSTEM_SLOTS));
}

// The colour a group of packages shares: its ecosystem's colour when every package has the same one,
// and var(--other) when they differ or the group is empty, so a mixed group never silently takes the
// colour of whichever package happened to come first.
export function sharedEcosystemColour(ecosystems) {
  const set = new Set(ecosystems);
  return set.size === 1 ? ecosystemColour([...set][0]) : "var(--other)";
}
