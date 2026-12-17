// Pure helpers for text drawn inside charts. No DOM. The full label stays in the <title> tooltip;
// these only shorten the drawn text so that narrow charts keep labels that differ from each other.

export const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

// Cut to `max` characters with a trailing ellipsis; nothing when there is no room for one.
export const ellipsize = (text, max) => (text.length <= max ? text : max < 2 ? "" : `${text.slice(0, max - 1)}…`);

// Cut from the front instead, for text whose end is the distinctive part.
export const ellipsizeStart = (text, max) => (text.length <= max ? text : max < 2 ? "" : `…${text.slice(text.length - (max - 1))}`);

// Cut each label to `max` characters from the end, except those that would then read the same as another
// label: those are cut from the front, where names that share a start differ.
export function distinctEllipsis(labels, max) {
  const cut = labels.map((l) => ellipsize(l, max));
  return cut.map((c, i) => (cut.indexOf(c) === cut.lastIndexOf(c) ? c : ellipsizeStart(labels[i], max)));
}

// A repo id ("org/name") as its name. The org is the same for most repos in a column.
export const repoLabel = (id) => id.slice(id.indexOf("/") + 1);


const SEPARATOR = /[-_./ ]/;

// The longest prefix shared by every label, cut back to just after a separator ("" when none).
export function sharedPrefix(labels) {
  if (labels.length < 2) return "";
  let end = 0;
  while (end < labels[0].length && labels.every((l) => l[end] === labels[0][end])) end++;
  // A prefix is a whole word: it ends on a separator, or right before one in every longer label.
  const wordEnd = (n) => SEPARATOR.test(labels[0][n - 1]) || labels.every((l) => l.length === n || SEPARATOR.test(l[n]));
  while (end > 0 && !wordEnd(end)) end--;
  return labels[0].slice(0, end);
}

// Display text for each label of one column, in order. Labels that fit are kept. A longer label loses
// the prefix its column shares ("…agent-mastra"), or is cut from the front when that is not enough.
export function columnLabels(labels, max) {
  const prefix = sharedPrefix(labels);
  return labels.map((label) => {
    if (label.length <= max) return label;
    if (prefix && label.length > prefix.length) {
      const rest = `…${label.slice(prefix.length).replace(/^[-_./ ]+/, "")}`;
      return rest.length <= max ? rest : ellipsizeStart(rest, max);
    }
    return ellipsizeStart(label, max);
  });
}

// ---- Package labels ----

// The language of a package, shown after the name of Dapr and Diagrid packages: "dapr · py" and
// "dapr · go" are different packages that share a name.
export const ECOSYSTEM_TAGS = { nuget: ".NET", pypi: "py", maven: "java", golang: "go", npm: "js", cargo: "rust" };
// Longer names for legends and boxes that have room. Every ecosystem needs one, GitHub Actions
// included: a legend without a name for it would print the raw "githubactions" slug.
export const ECOSYSTEM_NAMES = { nuget: ".NET", pypi: "Python", maven: "Java", golang: "Go", npm: "JS", cargo: "Rust", githubactions: "GitHub Actions" };

const TAG_JOIN = " · ";
const TAGGED = new Set(["dapr", "diagrid"]);

// { name, tag, text, title } for a package record. `tag` is null for packages that aren't Dapr or Diagrid
// ones; `text` is the drawn label and `title` the full tooltip.
export function pkgLabel(pkg) {
  const tag = TAGGED.has(pkg.category) ? (ECOSYSTEM_TAGS[pkg.ecosystem] ?? null) : null;
  return {
    name: pkg.name,
    tag,
    text: tag ? `${pkg.name}${TAG_JOIN}${tag}` : pkg.name,
    title: [pkg.name, pkg.family, pkg.id].filter((x) => x != null).join(TAG_JOIN),
  };
}

// Display strings of at most `max` characters for `items` ({ name, tag }) in one column. The names are
// fitted as columnLabels does, to the room left beside the tag, and the tag is appended whole. A tag that
// can't fit next to 2 characters of name is dropped.
export function fitLabels(items, max) {
  const room = (tag) => (tag ? max - (tag.length + TAG_JOIN.length) : max);
  const fit = (tag) => (room(tag) >= 2 ? tag : null);
  // Each tag group is cut to its own room, so a name only has to differ from names with the same tag.
  const out = new Array(items.length);
  const groups = new Map();
  items.forEach((item, i) => {
    const tag = fit(item.tag);
    if (!groups.has(tag)) groups.set(tag, []);
    groups.get(tag).push(i);
  });
  for (const [tag, idx] of groups) {
    const names = columnLabels(idx.map((i) => items[i].name), tag ? room(tag) : max);
    idx.forEach((i, j) => { out[i] = tag ? `${names[j]}${TAG_JOIN}${tag}` : names[j]; });
  }
  return out;
}
