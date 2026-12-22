import { expect, it } from "vitest";
import {
  preserveDocxMath,
  restoreDocxHeadingLinks,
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
