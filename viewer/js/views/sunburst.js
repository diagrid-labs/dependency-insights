// Sunburst of a repo's direct dependencies: repo -> ecosystem -> category -> package.
// D3 partition with click-to-zoom: click an ecosystem or category arc to zoom into it,
// click the centre to zoom out, click a package arc to open its package view.
// All text is set with .text(); nothing is parsed as HTML.
import { loadD3 } from "../d3.js";
import { sunburstTree } from "../data.js";
import { CATEGORY_LABELS, countLabel } from "../ui.js";
import { h } from "../dom.js";
import { fitLabels, pkgLabel } from "../labels.js";

const SIZE = 360;
const RADIUS = SIZE / 2;

function label(d) {
  if (d.depth === 2) return CATEGORY_LABELS[d.data.name] ?? d.data.name;
  return d.data.name;
}

function arcClass(d) {
  if (d.depth === 1) return "sb-eco";
  return `sb-cat-${d.data.category}`;
}

// Draws into container. packageHref(id) gives the link for a package arc.
// D3 loads on first use; if it cannot load, a short message replaces the chart.
// Returns a dispose function that stops running transitions.
export function drawSunburst(container, index, repoId, { ecosystems = null, packageHref }) {
  const data = sunburstTree(index, repoId, { ecosystems });
  const total = data.children.reduce((n, e) => n + e.children.reduce((m, c) => m + c.children.length, 0), 0);
  const figure = h("figure", { class: "sunburst" });
  container.append(figure);
  if (!total) {
    figure.append(h("figcaption", { class: "muted" }, "No direct dependencies in the selected ecosystems."));
    return () => {};
  }

  let disposed = false;
  let stop = () => {};
  loadD3().then((d3) => {
    if (!disposed) stop = draw(d3);
  }).catch((err) => {
    if (!disposed) figure.append(h("p", { class: "notice" }, `Could not load D3 for the chart: ${err.message}`));
  });
  return () => { disposed = true; stop(); };

  function draw(d3) {
    const root = d3.hierarchy(data).sum((d) => d.value || 0)
      .sort((a, b) => (a.depth === 3 ? 0 : b.value - a.value));
    d3.partition().size([2 * Math.PI, root.height + 1])(root);
    root.each((d) => { d.current = d; });

    // Fixed rings: a small centre, thin ecosystem and category rings, a wide package ring
    // so package names have room. Zooming changes angles only; the rings stay put.
    const rad = d3.scaleLinear().domain([0, 1, 2, 3, 4]).range([0, 0.27, 0.42, 0.57, 1].map((f) => f * RADIUS));
    const arc = d3.arc()
      .startAngle((d) => d.x0).endAngle((d) => d.x1)
      .padAngle((d) => Math.min((d.x1 - d.x0) / 2, 0.004)).padRadius(RADIUS)
      .innerRadius((d) => rad(d.y0)).outerRadius((d) => Math.max(rad(d.y0), rad(d.y1) - 1));

    const svg = d3.select(figure).append("svg")
      .attr("viewBox", [-RADIUS, -RADIUS, SIZE, SIZE])
      .attr("role", "img")
      .attr("aria-label", `Direct dependencies of ${repoId} by ecosystem and category`);

    const CHAR = 5.6; // average glyph width at 10px
    const visible = (d) => d.x1 - d.x0 > 1e-6;
    const midR = (d) => (rad(d.y0) + rad(d.y1)) / 2;
    // Package labels run along the radius; ecosystem and category labels along the arc.
    const maxChars = (d) => (d.depth === 3
      ? Math.floor((rad(d.y1) - rad(d.y0) - 6) / CHAR)
      : Math.floor(((d.x1 - d.x0) * midR(d) - 6) / CHAR));
    const labelVisible = (d) => visible(d) && (d.depth === 3 ? (d.x1 - d.x0) * midR(d) > 10 : maxChars(d) >= 3);
    const labelText = (d) => {
      const n = Math.max(3, maxChars(d));
      if (d.depth === 3) return fitLabels([pkgLabel(d.data)], n)[0];
      const t = label(d);
      return t.length > n ? `${t.slice(0, n - 1)}…` : t;
    };
    const labelTransform = (d) => {
      const a = ((d.x0 + d.x1) / 2) * 180 / Math.PI;
      const r = midR(d);
      if (d.depth === 3) return `rotate(${a - 90}) translate(${r},0) rotate(${a < 180 ? 0 : 180})`;
      return `rotate(${a - 90}) translate(${r},0) rotate(${a < 90 || a > 270 ? 90 : -90})`;
    };

    const nodes = root.descendants().slice(1);
    const path = svg.append("g").selectAll("path").data(nodes).join("path")
      .attr("class", (d) => `${arcClass(d)}${d.children ? " sb-zoomable" : " sb-leaf"}`)
      .attr("fill-opacity", (d) => (visible(d.current) ? 1 : 0))
      .attr("pointer-events", (d) => (visible(d.current) ? "auto" : "none"))
      .attr("d", (d) => arc(d.current));
    path.append("title").text((d) => (d.depth === 3
      ? `${pkgLabel(d.data).title} ${d.data.version == null ? "?" : d.data.version}`
      : `${label(d)}: ${countLabel(d.value, "package", "packages")}`));

    const labels = svg.append("g").attr("class", "sb-labels").attr("pointer-events", "none").attr("text-anchor", "middle")
      .selectAll("text").data(nodes).join("text")
      .attr("dy", "0.35em")
      .attr("fill-opacity", (d) => +labelVisible(d.current))
      .attr("transform", (d) => labelTransform(d.current))
      .text((d) => labelText(d.current));

    const centre = svg.append("g").attr("class", "sb-centre");
    centre.append("circle").attr("r", rad(1) - 1).attr("pointer-events", "all");
    const centreText = centre.append("text").attr("text-anchor", "middle").attr("dy", "0.35em");

    let focus = root;
    const setCentre = () => {
      centreText.text(focus === root ? countLabel(total, "package", "packages") : `‹ ${label(focus)}`);
      centre.style("cursor", focus === root ? null : "pointer");
      centre.select("circle").selectAll("title").data(focus === root ? [] : [0]).join("title").text("Zoom out");
    };
    setCentre();

    function zoom(p) {
      focus = p;
      setCentre();
      root.each((d) => {
        d.target = {
          x0: Math.max(0, Math.min(1, (d.x0 - p.x0) / (p.x1 - p.x0))) * 2 * Math.PI,
          x1: Math.max(0, Math.min(1, (d.x1 - p.x0) / (p.x1 - p.x0))) * 2 * Math.PI,
          y0: d.y0,
          y1: d.y1,
          depth: d.depth,
        };
        d.target.data = d.data;
      });
      const t = svg.transition().duration(500);
      path.transition(t)
        .tween("data", (d) => { const i = d3.interpolate({ x0: d.current.x0, x1: d.current.x1 }, { x0: d.target.x0, x1: d.target.x1 });
          return (tt) => { const v = i(tt); d.current = { ...d.target, x0: v.x0, x1: v.x1 }; }; })
        .filter(function (d) { return +this.getAttribute("fill-opacity") || visible(d.target); })
        .attr("fill-opacity", (d) => (visible(d.target) ? 1 : 0))
        .attr("pointer-events", (d) => (visible(d.target) ? "auto" : "none"))
        .attrTween("d", (d) => () => arc(d.current));
      labels.filter(function (d) { return +this.getAttribute("fill-opacity") || labelVisible(d.target); })
        .transition(t)
        .attr("fill-opacity", (d) => +labelVisible(d.target))
        .attrTween("transform", (d) => () => labelTransform(d.current))
        .on("end", function (d) { d3.select(this).text(labelText(d.target)); });
    }

    path.on("click", (event, d) => {
      if (d.children) zoom(d);
      else location.hash = packageHref(d.data.id);
    });
    centre.on("click", () => { if (focus !== root) zoom(focus.parent); });

    figure.append(h("figcaption", { class: "muted" },
      "Direct dependencies by ecosystem, then category. Click an arc to zoom in, the centre to zoom out, a package to open it."));

    return () => { svg.interrupt(); path.interrupt(); labels.interrupt(); };
  }
}
