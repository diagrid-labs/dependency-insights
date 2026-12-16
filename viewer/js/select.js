// Click handling shared by the charts that select on a click and open on a double-click.

export const DOUBLE_CLICK_MS = 300;

// Returns click(id) -> "single" or "double". A click is the second half of a double-click when it lands on the
// same id within DOUBLE_CLICK_MS of the one before; a single click takes effect at once.
export function clickTracker(now = () => Date.now()) {
  let lastId = null;
  let lastAt = -Infinity;
  return (id) => {
    const at = now();
    const double = lastId === id && at - lastAt < DOUBLE_CLICK_MS;
    lastId = double ? null : id;
    lastAt = at;
    return double ? "double" : "single";
  };
}

// Calls fn when Esc is pressed anywhere on the page. Returns the function that removes the listener.
export function onEscape(fn, doc = document) {
  const onKey = (event) => { if (event.key === "Escape") fn(event); };
  doc.addEventListener("keydown", onKey);
  return () => doc.removeEventListener("keydown", onKey);
}
