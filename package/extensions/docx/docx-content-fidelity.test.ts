import { expect, it } from "vitest";
import {
  preserveDocxMath,
  restoreDocxHeadingLinks,
  restoreDocxMath,
} from "./docx-content-fidelity";

it("preserves inline math, entities, and surrounding text in order", () => {
  const input =
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:eq="http://schemas.openxmlformats.org/officeDocument/2006/math"><w:p><w:r><w:t>before </w:t></w:r><eq:oMath><eq:r><eq:t>x&lt;3</eq:t></eq:r></eq:oMath><w:r><w:t> after</w:t></w:r></w:p></w:document>';
  const parsed = new DOMParser().parseFromString(
    preserveDocxMath(input),
    "application/xml",
  );
  expect(
    Array.from(parsed.getElementsByTagName("w:t"), (node) => node.textContent),
  ).toEqual(["before ", "x<3", " after"]);
  expect(parsed.getElementsByTagName("eq:oMath")).toHaveLength(0);
});

it("moves TOC destinations onto persistent heading IDs and leaves footnotes alone", () => {
  const input =
    '<p><a href="#_bookmark">Heading 1</a> <a href="#footnote-0">[1]</a></p><h2><a id="_bookmark"></a>Heading</h2>';
  const doc = new DOMParser().parseFromString(
    restoreDocxHeadingLinks(input),
    "text/html",
  );
  const heading = doc.querySelector("h2")!;
  expect(heading.id).toBeTruthy();
  expect(heading.getAttribute("data-toc-id")).toBe(heading.id);
  expect(doc.querySelector("p a")?.getAttribute("href")).toBe("#" + heading.id);
  expect(doc.querySelector('a[href="#footnote-0"]')).not.toBeNull();
  expect(heading.querySelector("a")).toBeNull();
});

it("turns supported math into editable nodes without interpreting literal LaTeX", () => {
  const input = `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><w:p>
    <m:oMath><m:f><m:num><m:r><m:t>1</m:t></m:r></m:num><m:den><m:r><m:t>x</m:t></m:r></m:den></m:f></m:oMath>
    <m:oMath><m:r><m:t>\\text{literal}</m:t></m:r></m:oMath>
  </w:p></w:document>`;
  const formulas = new Map<string, { latex: string; fallback: string }>();
  const marker = "\uE000docxmathabc:0\uE001";
  const xml = preserveDocxMath(input, (latex, fallback) => {
    formulas.set(marker, { latex, fallback });
    return marker;
  });
  const doc = new DOMParser().parseFromString(restoreDocxMath(`<p>before ${marker} after</p>`, formulas), "text/html");
  expect(doc.querySelector("span")?.getAttribute("data-latex")).toBe("\\frac{1}{x}");
  expect(doc.body.textContent).toBe("before (1)/(x) after");
  expect(xml).toContain("literal");
  expect(xml.split(marker)).toHaveLength(2);
});
