import JSZip from "jszip";
import type { Transaction } from "@tiptap/pm/state";

type WordMessage = { author: string; content: string; createdAt?: number };
type WordComment = WordMessage & { replies?: WordMessage[] };
type Marker = { id: string; edge: "start" | "end" };
const word = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const paragraphIdsNamespace =
  "http://schemas.microsoft.com/office/word/2010/wordml";
const extended = "http://schemas.microsoft.com/office/word/2012/wordml";

export type DocxImportedComment = WordComment & {
  selectedContent: string;
  anchorFrom: string;
  anchorTo: string;
  tabId: string;
};

export type DocxImportCallback = (
  comments?: readonly DocxImportedComment[],
  skipped?: readonly DocxSkippedContent[],
) => void;

export type DocxSkippedContent =
  | "macros"
  | "embedded objects"
  | "images"
  | "unsupported fonts"
  | "unsupported page layout"
  | "revision history (final text kept)";

function parseXml(xml: string) {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  return doc.getElementsByTagName("parsererror").length ? null : doc;
}

function readComments(commentsDoc: Document, extendedDoc: Document | null) {
  const metadata = new Map(
    Array.from(
      extendedDoc?.getElementsByTagNameNS(extended, "commentEx") ?? [],
    ).map(
      (el) =>
        [el.getAttributeNS(extended, "paraId")?.toUpperCase(), el] as const,
    ),
  );
  const records = new Map<
    string,
    {
      message: WordMessage;
      parent?: string;
      resolved: boolean;
    }
  >();
  const commentByParagraph = new Map<string, string>();
  for (const el of commentsDoc.getElementsByTagNameNS(word, "comment")) {
    const id = el.getAttributeNS(word, "id");
    const author = el.getAttributeNS(word, "author");
    if (!id || !author) continue;
    const paragraphs = Array.from(el.getElementsByTagNameNS(word, "p"));
    const paragraphIds = paragraphs.flatMap((p) => {
      const paraId = p.getAttributeNS(paragraphIdsNamespace, "paraId");
      return paraId ? [paraId.toUpperCase()] : [];
    });
    const info = paragraphIds
      .slice()
      .reverse()
      .map((key) => metadata.get(key))
      .find(Boolean);
    const parent = info
      ?.getAttributeNS(extended, "paraIdParent")
      ?.toUpperCase();
    const done = info?.getAttributeNS(extended, "done");
    const content = paragraphs
      .map((p) =>
        Array.from(p.getElementsByTagNameNS(word, "*"))
          .map((part) =>
            part.localName === "t"
              ? part.textContent
              : part.localName === "tab"
                ? "\t"
                : part.localName === "br"
                  ? "\n"
                  : "",
          )
          .join(""),
      )
      .join("\n");
    if (!content.trim()) continue;
    const createdAt = Date.parse(el.getAttributeNS(word, "date") ?? "");
    records.set(id, {
      message: {
        author,
        content,
        ...(Number.isFinite(createdAt) && { createdAt }),
      },
      parent,
      resolved: done === "1" || done === "true",
    });
    for (const paraId of paragraphIds) commentByParagraph.set(paraId, id);
  }

  const comments = new Map<string, WordComment>();
  for (const [id, record] of records) {
    if (!record.parent && !record.resolved)
      comments.set(id, { ...record.message });
  }
  // Word can reference another reply. dDocs uses a flat thread, so attach
  // descendants to the anchored root and never invent an anchor for a reply.
  const roots = new Map<string, WordComment | undefined>();
  for (const [id, record] of records) {
    if (!record.parent) continue;
    const path = new Set<string>();
    let current: string | undefined = id;
    let root: WordComment | undefined;
    while (current && !path.has(current)) {
      if (roots.has(current)) {
        root = roots.get(current);
        break;
      }
      if (comments.has(current)) {
        root = comments.get(current);
        break;
      }
      path.add(current);
      const parentId: string | undefined = records.get(current)?.parent;
      current = parentId ? commentByParagraph.get(parentId) : undefined;
    }
    for (const entry of path) roots.set(entry, root);
    if (root) (root.replies ??= []).push(record.message);
  }
  return comments;
}

export async function prepareDocxComments(
  arrayBuffer: ArrayBuffer,
  archive?: JSZip,
) {
  const zip = archive ?? (await JSZip.loadAsync(arrayBuffer));
  const documentXml = await zip.file("word/document.xml")?.async("string");
  const doc = documentXml && parseXml(documentXml);
  if (!doc) return null;
  const prepared = await prepareDocxCommentMarkers(zip, doc);
  if (!prepared) return null;
  zip.file("word/document.xml", new XMLSerializer().serializeToString(doc), { compression: "STORE" });
  return {
    arrayBuffer: await zip.generateAsync({ type: "arraybuffer", compression: "DEFLATE", compressionOptions: { level: 1 } }),
    ...prepared,
  };
}

export async function prepareDocxCommentMarkers(zip: JSZip, doc: Document) {
  const commentsFile = zip.file("word/comments.xml");
  if (!commentsFile) return null;
  const [commentsXml, extendedXml] = await Promise.all([
    commentsFile.async("string"),
    zip.file("word/commentsExtended.xml")?.async("string"),
  ]);
  const commentsDoc = parseXml(commentsXml);
  const extendedDoc = extendedXml ? parseXml(extendedXml) : null;
  if (!commentsDoc || (extendedXml && !extendedDoc)) return null;
  const comments = readComments(commentsDoc, extendedDoc);
  if (!comments.size) return null;

  // Random literal markers survive Mammoth's semantic conversion but cannot
  // match text authored in the source. Only mutate this in-memory copy.
  const prefix = `\uE000${crypto.randomUUID().replace(/-/g, "")}:`;
  const markers: Marker[] = [];
  for (const el of Array.from(doc.getElementsByTagNameNS(word, "*"))) {
    const edge =
      el.localName === "commentRangeStart"
        ? "start"
        : el.localName === "commentRangeEnd"
          ? "end"
          : null;
    const id = edge && el.getAttributeNS(word, "id");
    if (!edge || !id || !comments.has(id)) continue;
    // Never manufacture runs directly under the body, table or paragraph properties.
    if (!hasWordParagraph(el)) continue;
    const run = doc.createElementNS(word, "w:r");
    const text = doc.createElementNS(word, "w:t");
    text.textContent = `${prefix}${markers.length}\uE001`;
    run.append(text);
    el.replaceWith(run);
    markers.push({ id, edge });
  }
  if (!markers.length) return null;
  return {
    stripMarkers(transaction: Transaction) {
      return stripDocxCommentMarkers(transaction, prefix, markers, comments);
    },
  };
}

function hasWordParagraph(el: Element) {
  for (let parent = el.parentElement; parent; parent = parent.parentElement) {
    if (parent.namespaceURI === word && parent.localName === "p") return true;
  }
  return false;
}

export function stripDocxCommentMarkers(
  transaction: Transaction,
  prefix: string,
  markers: readonly Marker[],
  comments: ReadonlyMap<string, WordComment>,
) {
  const found: { from: number; to: number; marker: Marker }[] = [];
  const pattern = new RegExp(`${prefix}(\\d+)\uE001`, "g");
  transaction.doc.descendants((node, pos) => {
    if (!node.text) return;
    for (const match of node.text.matchAll(pattern)) {
      const marker = markers[Number(match[1])];
      if (!marker) continue;
      const from = pos + match.index!;
      found.push({ marker, from, to: from + match[0].length });
    }
  });

  // Remove markers before dispatch so they never reach Yjs, editor content,
  // autosave, collaborators, or a separate undo step.
  for (const { from, to } of found.slice().reverse())
    transaction.delete(from, to);
  if (transaction.doc.textContent.includes(prefix)) {
    throw new Error("DOCX comment markers could not be removed");
  }
  const positions = new Map<string, { start: number[]; end: number[] }>();
  // Descendants yields markers in document order; only previous removals affect an offset.
  let removed = 0;
  for (const { marker, from, to } of found) {
    const range = positions.get(marker.id) ?? { start: [], end: [] };
    range[marker.edge].push(from - removed);
    removed += to - from;
    positions.set(marker.id, range);
  }
  return Array.from(positions).flatMap(([id, { start, end }]) => {
    const comment = comments.get(id);
    const [from] = start;
    const [to] = end;
    if (!comment || start.length !== 1 || end.length !== 1 || from >= to)
      return [];
    const selectedContent = transaction.doc.textBetween(from, to, "\n");
    return selectedContent.trim()
      ? [{ ...comment, from, to, selectedContent }]
      : [];
  });
}
