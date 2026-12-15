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


// Repo group names ("org · language") as drawn on a narrow chart: just the part after " · ". Where two groups
// share that part, the org stays, minus the start all the orgs in that clash have in common ("labs · other").
export function narrowGroupNames(names) {
  const split = names.map((n) => {
    const i = n.indexOf(" · ");
    return i < 0 ? { org: null, rest: n } : { org: n.slice(0, i), rest: n.slice(i + 3) };
  });
  const clashes = (s) => s.org != null && split.filter((o) => o.rest === s.rest).length > 1;
  const orgs = [...new Set(split.filter(clashes).map((s) => s.org))];
  let start = 0;
  while (orgs.length > 1 && orgs.every((o) => start < o.length && o[start] === orgs[0][start])) start++;
  return split.map((s) => {
    if (!clashes(s)) return s.rest;
    const tail = s.org.slice(start).replace(/^[-_./ ]+/, "");
    return `${tail || s.org} · ${s.rest}`;
  });
}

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
