// Runs draw(libs) once the chart libraries have loaded and again whenever the box changes width.
// load() resolves to the libraries, lib names the library in the failure notice.
// Returns a dispose function.
import { h } from "../dom.js";

export function withChart(box, lib, what, load, draw) {
  let disposed = false;
  let observer = null;
  load().then((libs) => {
    if (disposed) return;
    draw(libs);
    if (typeof ResizeObserver === "function") {
      let last = box.clientWidth;
      observer = new ResizeObserver(() => { if (box.clientWidth !== last) { last = box.clientWidth; draw(libs); } });
      observer.observe(box);
    }
  }).catch((err) => {
    if (!disposed) box.append(h("p", { class: "notice" }, `Could not load ${lib} for the ${what}: ${err.message}`));
  });
  return () => { disposed = true; observer?.disconnect(); };
}
