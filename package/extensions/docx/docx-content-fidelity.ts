import { v4 as uuid } from "uuid";

const WORD = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const MATH = "http://schemas.openxmlformats.org/officeDocument/2006/math";

function mathLatex(node: Element): string | null {
  if (node.namespaceURI !== MATH || node.localName.endsWith("Pr")) return "";
  if (node.localName === "t") {
    const text = node.textContent ?? "";
    // Do not pass arbitrary Word text through as LaTeX commands.
    return /^[a-zA-Z0-9 +−=<>*/().,:|!?-]*$/.test(text) ? text : null;
  }
  const children = Array.from(node.children);
  const part = (name: string) => {
    const child = children.find(
      (el) => el.namespaceURI === MATH && el.localName === name,
    );
    return child ? mathLatex(child) : "";
  };
  const parts = (...names: string[]) => {
    const values = names.map(part);
    return values.some((value) => value === null)
      ? null
      : (values as string[]);
  };
  switch (node.localName) {
    case "f": {
      const v = parts("num", "den");
      return v && `\\frac{${v[0]}}{${v[1]}}`;
    }
    case "sSup":
    case "sSub":
    case "sSubSup": {
      const v = parts("e", "sub", "sup");
      return v && `${v[0]}${v[1] ? `_{${v[1]}}` : ""}${v[2] ? `^{${v[2]}}` : ""}`;
    }
    case "rad": {
      const v = parts("deg", "e");
      return v && `\\sqrt${v[0] ? `[${v[0]}]` : ""}{${v[1]}}`;
    }
    case "oMath":
    case "r":
    case "e":
    case "num":
    case "den":
    case "sub":
    case "sup":
    case "deg": {
      const values = children.map(mathLatex);
      return values.some((value) => value === null) ? null : values.join("");
    }
    default:
      return null;
  }
}

function mathText(node: Element): string {
  if (node.namespaceURI !== MATH || node.localName.endsWith("Pr")) return "";
  const children = Array.from(node.children);
  const part = (name: string) => {
    const child = children.find(
      (el) => el.namespaceURI === MATH && el.localName === name,
    );
    return child ? mathText(child) : "";
  };
  switch (node.localName) {
    case "t":
      return node.textContent ?? "";
    case "f":
      return `(${part("num")})/(${part("den")})`;
    case "sSup":
      return `${part("e")}^(${part("sup")})`;
    case "sSub":
      return `${part("e")}_(${part("sub")})`;
    case "sSubSup":
      return `${part("e")}_(${part("sub")})^(${part("sup")})`;
    case "rad":
      return part("deg")
        ? `root(${part("deg")}, ${part("e")})`
        : `√(${part("e")})`;
    default:
      return children.map(mathText).join("");
  }
}

/** Mammoth ignores OMML. Preserve it as readable text in the same paragraph. */
export function preserveDocxMath(
  xml: string,
  toMarker: (latex: string, fallback: string) => string = (_, fallback) =>
    fallback,
): string {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  return preserveDocxMathInDocument(doc, toMarker)
    ? new XMLSerializer().serializeToString(doc)
    : xml;
}

export function preserveDocxMathInDocument(
  doc: Document,
  toMarker: (latex: string, fallback: string) => string,
): boolean {
  if (doc.documentElement.namespaceURI !== WORD) return false;
  let changed = false;
  for (const eq of Array.from(doc.getElementsByTagNameNS(MATH, "oMath"))) {
    const outer = eq.parentElement;
    const target =
      outer?.namespaceURI === MATH &&
      outer.localName === "oMathPara" &&
      outer.childElementCount === 1
        ? outer
        : eq;
    const parent = target.parentElement;
    if (
      parent?.namespaceURI !== WORD ||
      !["p", "hyperlink", "ins"].includes(parent.localName)
    )
      continue;
    const value = mathText(eq);
    if (!value) continue;
    const prefix = doc.documentElement.prefix;
    const run = doc.createElementNS(WORD, prefix ? prefix + ":r" : "r");
    const text = doc.createElementNS(WORD, prefix ? prefix + ":t" : "t");
    text.setAttributeNS(
      "http://www.w3.org/XML/1998/namespace",
      "xml:space",
      "preserve",
    );
    const latex = mathLatex(eq);
    text.textContent = latex ? toMarker(latex, value) : value;
    run.append(text);
    target.replaceWith(run);
    changed = true;
  }
  return changed;
}

export function restoreDocxMath(
  html: string,
  formulas: ReadonlyMap<string, { latex: string; fallback: string }>,
): string {
  if (!formulas.size) return html;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const matches: Text[] = [];
  let node: Node | null;
  while ((node = walker.nextNode())) {
    if (/\uE000docxmath/.test(node.nodeValue ?? "")) matches.push(node as Text);
  }
  for (const text of matches) {
    const pieces = text.data.split(/(\uE000docxmath[0-9a-f-]+:\d+\uE001)/);
    text.replaceWith(...pieces.map((piece) => {
      const formula = formulas.get(piece);
      if (!formula) return doc.createTextNode(piece);
      const span = doc.createElement("span");
      span.setAttribute("data-type", "inlineMath");
      span.setAttribute("data-latex", formula.latex);
      span.textContent = formula.fallback;
      return span;
    }));
  }
  return doc.body.innerHTML;
}

/** Empty bookmark elements do not survive the editor schema. Move linked
 * heading bookmarks onto the existing persistent heading IDs instead.
 */
export function restoreDocxHeadingLinks(html: string): string {
  if (!html.includes('href="#')) return html;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const links = new Map<string, HTMLAnchorElement[]>();
  for (const link of doc.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')) {
    const fragment = link.getAttribute("href")?.slice(1);
    if (!fragment) continue;
    const matching = links.get(fragment);
    if (matching) matching.push(link);
    else links.set(fragment, [link]);
  }
  let changed = false;
  for (const heading of doc.querySelectorAll("h1,h2,h3,h4,h5,h6")) {
    const anchors = Array.from(
      heading.querySelectorAll("a[id]:not([href])"),
    ).filter((anchor) => !anchor.textContent && links.has(anchor.id));
    if (!anchors.length) continue;
    const id = uuid();
    heading.id = id;
    // The editor's TOC plugin assigns a new ID when data-toc-id is missing.
    heading.setAttribute("data-toc-id", id);
    for (const anchor of anchors) {
      for (const link of links.get(anchor.id) ?? [])
        link.setAttribute("href", "#" + id);
      links.delete(anchor.id);
      anchor.remove();
    }
    changed = true;
  }
  return changed ? doc.body.innerHTML : html;
}
