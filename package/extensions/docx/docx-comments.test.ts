import { readFile } from "node:fs/promises";
import { CheckBox, Document as WordDocument, ImageRun, Packer, Paragraph, TextRun } from "docx";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Editor } from "@tiptap/react";
import {
  ySyncPluginKey,
  relativePositionToAbsolutePosition,
} from "@tiptap/y-tiptap";
import { applyUpdate, decodeRelativePosition, Doc } from "yjs";
import { toUint8Array } from "js-base64";
import JSZip from "jszip";
import mammoth from "mammoth";
import { createHeadlessEditorRuntime, getHeadlessExtensions } from "../../hooks/use-headless-editor";
import { createCommentAnchorFromEditor } from "../comment/comment-decoration-plugin";
import { handleMarkdownContent } from "../mardown-paste-handler";
import { prepareDocxComments, type DocxImportedComment } from "./docx-comments";
import { readDocxSpacingFromArchive } from "./docx-spacing";

// Vitest uses Mammoth's Node entry; production uses its browser entry.
vi.mock("mammoth", async (importOriginal) => {
  const { default: mammoth } = await importOriginal<typeof import("mammoth")>();
  return {
    default: {
      ...mammoth,
      convertToHtml: (
        input: { buffer?: Buffer; arrayBuffer?: ArrayBuffer },
        options: Parameters<typeof mammoth.convertToHtml>[1],
      ) =>
        mammoth.convertToHtml(
          { buffer: input.buffer ?? Buffer.from(input.arrayBuffer!) },
          options,
        ),
    },
  };
});

const w = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const w14 = "http://schemas.microsoft.com/office/word/2010/wordml";
const w15 = "http://schemas.microsoft.com/office/word/2012/wordml";
const run = (text: string) =>
  `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`;
const range = (id: number, body: string) =>
  `<w:commentRangeStart w:id="${id}"/>${body}<w:commentRangeEnd w:id="${id}"/>`;
const comment = (id: number, author: string, paraId: string, date?: string) =>
  `<w:comment w:id="${id}" w:author="${author}"${date ? ` w:date="${date}"` : ""}><w:p w14:paraId="${paraId}">${run("A note")}</w:p></w:comment>`;

async function fixture(body: string, comments?: string, extended?: string) {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  );
  zip.file(
    "_rels/.rels",
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  );
  zip.file(
    "word/document.xml",
    `<w:document xmlns:w="${w}"><w:body>${body}</w:body></w:document>`,
  );
  if (comments)
    zip.file(
      "word/comments.xml",
      `<w:comments xmlns:w="${w}" xmlns:w14="${w14}">${comments}</w:comments>`,
    );
  if (extended)
    zip.file(
      "word/commentsExtended.xml",
      `<w15:commentsEx xmlns:w15="${w15}">${extended}</w15:commentsEx>`,
    );
  return zip.generateAsync({ type: "arraybuffer" });
}

const teardown: (() => void)[] = [];
afterEach(() => teardown.splice(0).forEach((dispose) => dispose()));

function makeEditor(schemaVersion: number) {
  const ydoc = new Doc();
  const editor = new Editor({
    element: document.createElement("div"),
    extensions: getHeadlessExtensions({
      schemaVersion,
      ydoc,
      field: "tabs_non_default",
    }),
  });
  teardown.push(() => {
    editor.destroy();
    ydoc.destroy();
  });
  return { editor, ydoc };
}

async function importWithComments(editor: Editor, data: ArrayBuffer) {
  const prepared = await prepareDocxComments(data);
  expect(prepared).not.toBeNull();
  const { value } = await mammoth.convertToHtml(
    { buffer: Buffer.from(prepared!.arrayBuffer) },
    { ignoreEmptyParagraphs: false },
  );
  const html = await readDocxSpacingFromArchive(prepared!.arrayBuffer, value);
  let ranges: ReturnType<NonNullable<typeof prepared>["stripMarkers"]> = [];
  await handleMarkdownContent(editor.view, html, undefined, {
    preserveEmptyParagraphs: true,
    preserveLiteralText: true,
    beforeDispatch: (tr) => {
      ranges = prepared!.stripMarkers(tr);
    },
  });
  return ranges;
}

describe.each([1, 2])("Word comments with dDoc schema v%i", (schemaVersion) => {
  it("anchors the actual occurrence without putting tokens into Yjs", async () => {
    const { editor, ydoc } = makeEditor(schemaVersion);
    const data = await fixture(
      `<w:p>${run("same phrase, then ")}${range(1, run("same phrase"))}${run(".")}</w:p>`,
      comment(1, "Alice", "12345678"),
    );
    const [imported] = await importWithComments(editor, data);
    expect(imported).toMatchObject({
      author: "Alice",
      selectedContent: "same phrase",
    });
    expect(editor.state.doc.textContent).toBe("same phrase, then same phrase.");
    expect(editor.state.doc.textBetween(0, imported.from)).toBe(
      "same phrase, then ",
    );
    const anchor = createCommentAnchorFromEditor(
      editor,
      imported.from,
      imported.to,
    );
    expect(anchor).not.toBeNull();
    const { type, binding } = ySyncPluginKey.getState(editor.state);
    expect(type).toBe(ydoc.getXmlFragment("tabs_non_default"));
    const from = relativePositionToAbsolutePosition(
      ydoc,
      type,
      anchor!.anchorFrom,
      binding.mapping,
    );
    expect(from).toBe(imported.from);
    expect(type.toString()).not.toMatch(/[\uE000\uE001]/);
  });

  it("keeps replies on their anchored thread and skips resolved or unanchored threads", async () => {
    const { editor } = makeEditor(schemaVersion);
    const data = await fixture(
      `<w:p>${range(1, run("keep "))}${range(2, run("resolved "))}${range(3, run("reply"))}</w:p>`,
      [1, 2, 3, 4, 5, 6]
        .map((i) =>
          comment(
            i,
            i === 3 ? "Bob" : i === 5 ? "Charlie" : "Alice",
            "1234567" + i,
          ),
        )
        .join(""),
      '<w15:commentEx w15:paraId="12345672" w15:done="1"/><w15:commentEx w15:paraId="12345673" w15:paraIdParent="12345671"/><w15:commentEx w15:paraId="12345675" w15:paraIdParent="12345673"/><w15:commentEx w15:paraId="12345676" w15:paraIdParent="12345672"/>',
    );
    const imported = await importWithComments(editor, data);
    expect(imported).toHaveLength(1);
    expect(imported[0]).toMatchObject({
      selectedContent: "keep ",
      replies: [
        { author: "Bob", content: "A note" },
        { author: "Charlie", content: "A note" },
      ],
    });
    expect(editor.state.doc.textContent).toBe("keep resolved reply");
  });
});

it("uses the original import path without a Word comment part", async () => {
  expect(
    await prepareDocxComments(
      await fixture(`<w:p>${run("no comments")}</w:p>`),
    ),
  ).toBeNull();
});

async function runWordImport(
  editor: Editor,
  data: ArrayBuffer | Promise<ArrayBuffer>,
  resolveEditor?: () => Editor,
) {
  const file = new File([], "with-comments.docx");
  Object.defineProperty(file, "arrayBuffer", { value: async () => data });
  const click = vi
    .spyOn(HTMLInputElement.prototype, "click")
    .mockImplementation(function (this: HTMLInputElement) {
      Object.defineProperty(this, "files", { value: [file] });
      this.dispatchEvent(new Event("change"));
    });
  try {
    return await new Promise<{
      comments?: readonly DocxImportedComment[];
      skipped?: readonly string[];
    }>((resolve, reject) => {
      editor.commands.uploadDocxFile(
        undefined,
        (error) => reject(new Error(error)),
        (comments, skipped) => resolve({ comments, skipped }),
        resolveEditor,
      );
    });
  } finally {
    click.mockRestore();
  }
}

// Exercise the exact command called by both Microsoft Word import menus.
it("hands anchored Word threads and replies to the host without an omission warning", async () => {
  const { editor } = makeEditor(2);
  const data = await fixture(
    `<w:p>${run("repeat ")}${range(1, run("repeat"))}</w:p>`,
    comment(1, "Alice", "12345678", "2023-01-02T09:12:34Z") +
      comment(2, "Bob", "23456789", "2023-01-03T16:37:45Z"),
    '<w15:commentEx w15:paraId="23456789" w15:paraIdParent="12345678"/>',
  );
  const { comments, skipped } = await runWordImport(editor, data);
  expect(comments?.[0]).toMatchObject({
    author: "Alice",
    content: "A note",
    createdAt: 1672650754000,
    replies: [{ author: "Bob", content: "A note", createdAt: 1672763865000 }],
    tabId: "tabs_non_default",
    selectedContent: "repeat",
    anchorFrom: expect.any(String),
    anchorTo: expect.any(String),
  });
  expect(skipped).toBeUndefined();
  expect(editor.state.doc.textContent).toBe("repeat repeat");
});

it("inserts into the original tab if its editor remounts while the Word file loads", async () => {
  const { editor, ydoc } = makeEditor(2);
  const data = await fixture(
    `<w:p>${range(1, run("Imported into Tab 2"))}</w:p>`,
    comment(1, "Alice", "12345678"),
  );
  let resolveFile!: (data: ArrayBuffer) => void;
  let active = editor;
  const pending = runWordImport(
    editor,
    new Promise((resolve) => {
      resolveFile = resolve;
    }),
    () => active,
  );
  editor.destroy();
  active = new Editor({
    element: document.createElement("div"),
    extensions: getHeadlessExtensions({
      schemaVersion: 2,
      ydoc,
      field: "tabs_non_default",
    }),
  });
  teardown.push(() => active.destroy());
  resolveFile(data);
  const { comments } = await pending;
  expect(active.getText().trim()).toBe("Imported into Tab 2");
  expect(comments?.[0]).toMatchObject({
    tabId: "tabs_non_default",
    selectedContent: "Imported into Tab 2",
  });
});

it("does not insert into another tab or report success if the destination changes", async () => {
  const { editor, ydoc } = makeEditor(2);
  const data = await fixture(
    `<w:p>${range(1, run("Original tab only"))}</w:p>`,
    comment(1, "Alice", "12345678"),
  );
  const other = new Editor({
    element: document.createElement("div"),
    extensions: getHeadlessExtensions({
      schemaVersion: 2,
      ydoc,
      field: "other_tab",
    }),
  });
  teardown.push(() => other.destroy());
  let resolveFile!: (data: ArrayBuffer) => void;
  let active = editor;
  const pending = runWordImport(
    editor,
    new Promise((resolve) => {
      resolveFile = resolve;
    }),
    () => active,
  );
  active = other;
  resolveFile(data);
  await expect(pending).rejects.toThrow("The destination tab changed.");
  expect(editor.getText()).toBe("");
  expect(other.getText()).toBe("");
});

it("does not report a successful import if the editor rejects the text transaction", async () => {
  const { editor } = makeEditor(2);
  const data = await fixture(
    `<w:p>${range(1, run("Import rejected by the editor"))}</w:p>`,
    comment(1, "Alice", "12345678"),
  );
  const view = editor.view;
  const dispatch = view.dispatch.bind(view);
  const guard = vi.spyOn(view, "dispatch").mockImplementation((tr) => {
    if (!tr.docChanged) dispatch(tr);
  });
  try {
    await expect(runWordImport(editor, data)).rejects.toThrow(
      "No content could be added",
    );
    expect(editor.getText()).toBe("");
  } finally {
    guard.mockRestore();
  }
});

it("only reports omissions the importer actually detected", async () => {
  const { editor } = makeEditor(2);
  const archive = await JSZip.loadAsync(
    await fixture(`<w:p>${run("[Media not embedded]")}</w:p><w:altChunk/>`),
  );
  archive.file("word/vbaProject.bin", "synthetic test data, not a macro");
  const { skipped } = await runWordImport(
    editor,
    await archive.generateAsync({ type: "arraybuffer" }),
  );
  expect(skipped).toEqual(["macros", "embedded objects"]);
  expect(editor.state.doc.textContent).toBe("[Media not embedded]");
});

it("does not mistake a source placeholder for skipped media", async () => {
  const { editor } = makeEditor(2);
  const result = await runWordImport(
    editor,
    await fixture(`<w:p>${run("[Media not embedded]")}</w:p>`),
  );
  expect(result.skipped).toBeUndefined();
  expect(editor.state.doc.textContent).toBe("[Media not embedded]");
});


it.each(['Code Block', 'dDocs Code'])('keeps images alongside text styled as %s', async (name) => {
  const { editor } = makeEditor(2);
  const image = new ImageRun({
    type: 'png',
    data: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'),
    transformation: { width: 80, height: 80 },
    altText: { name: 'Output', title: 'Output', description: 'Console output' },
  });
  const data = await Packer.toArrayBuffer(new WordDocument({
    styles: { paragraphStyles: [{ id: 'Code', name }] },
    sections: [{ children: [
      new Paragraph({ style: 'Code', children: [new TextRun('Screenshot'), image] }),
    ] }],
  }));
  await runWordImport(editor, data);
  expect(editor.getText()).toContain('Screenshot');
  expect(editor.getHTML()).toContain('alt="Console output"');
});

it.each([
  [1, "dDocs Code"],
  [1, "Code Block"],
  [2, "dDocs Code"],
  [2, "Code Block"],
] as const)("imports editable Word task items, %s schema code (%s) and quotes", async (schemaVersion, codeStyle) => {
  const { editor } = makeEditor(schemaVersion);
  const data = await Packer.toArrayBuffer(new WordDocument({
    styles: { paragraphStyles: [
      { id: "DdocsCode", name: codeStyle },
      { id: "Quote", name: "Quote" },
    ] },
    sections: [{ children: [
      new Paragraph({ children: [new CheckBox({ checked: true }), new TextRun(" Finished")] }),
      new Paragraph({ children: [new CheckBox({ checked: false }), new TextRun(" Pending")] }),
      new Paragraph({ style: "DdocsCode", children: [new TextRun("def f():"), new TextRun({ break: 1, text: "  return 1" })] }),
      new Paragraph({ style: "Quote", text: "Quoted text" }),
      new Paragraph("☐ Ordinary text"),
    ] }],
  }));
  await runWordImport(editor, data);
  const result: unknown[] = [];
  editor.state.doc.descendants((node) => {
    if (node.type.name === "taskItem") result.push([node.attrs.checked, node.textContent]);
    if (node.type.name === "codeBlock" || node.type.name === "blockquote")
      result.push([node.type.name, node.textContent]);
  });
  expect(result).toEqual([
    [true, "Finished"], [false, "Pending"],
    ["codeBlock", "def f():\n  return 1"],
    ["blockquote", "Quoted text"],
  ]);
  expect(editor.state.doc.textContent).toContain("☐ Ordinary text");
});

const fullQaPath = process.env.DOCX_LAYOUT_QA_FIXTURE;
it.runIf(Boolean(fullQaPath)).each([1, 2])(
  "imports the full attached Word fixture into schema %i",
  async (schemaVersion) => {
    const { editor } = makeEditor(schemaVersion);
    const data = Uint8Array.from(await readFile(fullQaPath!)).buffer;
    const { comments, skipped } = await runWordImport(editor, data);
    const nodes: Array<{ type: string; attrs: Record<string, unknown>; text: string }> = [];
    editor.state.doc.descendants((node) => {
      nodes.push({ type: node.type.name, attrs: node.attrs, text: node.textContent });
    });
    const math = nodes.find(({ type }) => type === "inlineMath");
    expect(math?.attrs.latex).toBe("x=2+3");
    const image = nodes.findIndex(({ attrs }) => String(attrs.alt ?? "").startsWith("QA-ALT:"));
    expect(nodes[image]?.attrs).toMatchObject({ dataFloat: "left", width: 180 });
    const wrapText = nodes.findIndex(({ type, text }) => type === "paragraph" && text.startsWith("QA-WRAP:"));
    expect(wrapText).toBeGreaterThan(image);
    expect(nodes.some(({ type }) => type === "pageBreak")).toBe(true);
    expect(nodes.some(({ type, attrs }) => type === "orderedList" && attrs.start === 5)).toBe(true);
    expect(nodes.some(({ attrs }) => attrs.rowspan === 2)).toBe(true);
    expect(editor.getHTML()).toContain("Imported headers and footers (text only)");
    expect(editor.getHTML()).toMatch(/<mark[^>]*>yellow highlight<\/mark>/);
    expect(comments).toHaveLength(2);
    expect(comments?.flatMap(({ replies }) => replies ?? [])).toHaveLength(1);
    expect(skipped).toEqual(expect.arrayContaining(["unsupported page layout", "revision history (final text kept)"]));
  },
);

it.each([1, 2])("returns durable default-tab anchors and warnings from headless DOCX schema %i", async (schemaVersion) => {
  const data = await fixture(
    `<w:p>${run("same phrase, then ")}${range(1, run("same phrase"))}</w:p><w:sectPr><w:cols w:num="2"/></w:sectPr>`,
    comment(1, "Alice", "12345678") +
      comment(2, "Bob", "23456789"),
    '<w15:commentEx w15:paraId="23456789" w15:paraIdParent="12345678"/>',
  );
  const file = new File([], "comment.docx");
  Object.defineProperty(file, "arrayBuffer", { value: async () => data });
  const runtime = createHeadlessEditorRuntime();
  const upload = vi.fn();
  const result = await runtime.getDocxImportResult(file, upload, { schemaVersion });
  expect(result?.skipped).toContain("unsupported page layout");
  expect(result?.comments).toHaveLength(1);
  const [thread] = result!.comments;
  expect(thread).toMatchObject({ author: "Alice", selectedContent: "same phrase", tabId: "default", replies: [{ author: "Bob", content: "A note" }] });

  const ydoc = new Doc();
  applyUpdate(ydoc, toUint8Array(result!.content));
  const editor = new Editor({ extensions: getHeadlessExtensions({ ydoc, schemaVersion, field: "default" }) });
  teardown.push(() => { editor.destroy(); ydoc.destroy(); });
  const { type, binding } = ySyncPluginKey.getState(editor.state);
  const resolve = (anchor: string) => relativePositionToAbsolutePosition(
    ydoc, type, decodeRelativePosition(toUint8Array(anchor)), binding.mapping,
  );
  expect(editor.state.doc.textContent).toBe("same phrase, then same phrase");
  expect(editor.state.doc.textBetween(0, resolve(thread.anchorFrom)!)).toBe("same phrase, then ");
  expect(editor.state.doc.textBetween(resolve(thread.anchorFrom)!, resolve(thread.anchorTo)!)).toBe("same phrase");

  const legacy = await runtime.getYjsContentFromDocx(file, upload, { schemaVersion });
  expect(typeof legacy).toBe("string");
});

it("preserves nested and adjacent comment positions in document order", async () => {
  const { editor } = makeEditor(2);
  const data = await fixture(
    `<w:p>${run("prefix ")}${range(1, run("alpha ") + range(2, run("beta")) + run(" gamma"))}${range(3, run(" delta"))}</w:p>`,
    comment(1, "Alice", "12345678") + comment(2, "Bob", "ABCDEF12") + comment(3, "Carol", "ABCDEF34"),
  );
  const imports = await importWithComments(editor, data);
  expect(imports.map(({ author, from, to }) => [author, editor.state.doc.textBetween(0, from), editor.state.doc.textBetween(from, to)])).toEqual([
    ["Alice", "prefix ", "alpha beta gamma"],
    ["Bob", "prefix alpha ", "beta"],
    ["Carol", "prefix alpha beta gamma", " delta"],
  ]);
});

it("parses the main Word XML once outside Mammoth", async () => {
  const data = await fixture(
    `<w:p>${range(1, run("anchor"))}</w:p><w:sectPr><w:cols w:num="2"/></w:sectPr>`,
    comment(1, "Alice", "12345678"),
  );
  const parser = vi.spyOn(DOMParser.prototype, "parseFromString");
  try {
    const { editor } = makeEditor(2);
    await runWordImport(editor, data);
    const mainDocumentParses = parser.mock.calls.filter(([xml, type]) =>
      type === "application/xml" && xml.includes("<w:document"),
    );
    expect(mainDocumentParses).toHaveLength(1);
  } finally {
    parser.mockRestore();
  }
});

const fontRun = (font: string, text: string) =>
  `<w:r><w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}"/></w:rPr><w:t>${text}</w:t></w:r>`;

it("warns about an unavailable Word font without changing its name or text", async () => {
  const { editor } = makeEditor(2);
  const data = await fixture(`<w:p>${fontRun("Unavailable QA Family", "Keep me")}</w:p>`);
  const { skipped } = await runWordImport(editor, data);
  expect(skipped).toEqual(["unsupported fonts"]);
  expect(editor.getHTML()).toContain("Unavailable QA Family");
  expect(editor.state.doc.textContent).toBe("Keep me");
});

it("recognizes known and consumer-provided fonts in the headless path", async () => {
  const data = await fixture(`<w:p>${fontRun("Arial", "Baseline")}${fontRun("Consumer QA Font", "Custom")}</w:p>`);
  const file = new File([], "fonts.docx");
  Object.defineProperty(file, "arrayBuffer", { value: async () => data });
  const runtime = createHeadlessEditorRuntime();
  const upload = vi.fn();
  const result = await runtime.getDocxImportResult(file, upload, {
    fonts: [{ family: "Consumer QA Font, sans-serif" }],
  });
  expect(result?.skipped).toEqual([]);
  expect((await runtime.getDocxImportResult(file, upload))?.skipped).toEqual(["unsupported fonts"]);
});

it("does not warn about a source font replaced by the editor's code-block styling", async () => {
  const { editor } = makeEditor(2);
  const data = await fixture(`<w:p>${fontRun("Unavailable QA Code Face", "\uEC03hello")}</w:p><w:p>${run("\uEC02")}</w:p>`);
  const { skipped } = await runWordImport(editor, data);
  expect(skipped).toBeUndefined();
  expect(editor.getHTML()).toContain("<pre");
});
