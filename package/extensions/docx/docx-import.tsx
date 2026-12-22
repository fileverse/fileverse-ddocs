/* eslint-disable @typescript-eslint/no-explicit-any */
import { Extension, type Editor } from "@tiptap/core";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import { fromUint8Array } from "js-base64";
import { encodeRelativePosition } from "yjs";
import { createCommentAnchorFromEditor } from "../comment/comment-decoration-plugin";
import type { DocxImportCallback, DocxSkippedContent } from "./docx-comments";
import { inlineLoader } from "../../utils/inline-loader";
import { IpfsImageUploadResponse, type FontDescriptor } from "../../types";
import { getRegisteredFonts, primaryToken } from "../../utils/font-loader";
import { FONT_STACK } from "../../utils/typography";
import { handleMarkdownContent } from "../mardown-paste-handler";
import { readDocxSpacingFromArchive } from "./docx-spacing";
import { DOCX_BLOCK_STYLE_MAP } from "./docx-blocks";
import { prepareDocxFidelity } from "./docx-fidelity";

export const DOCX_STYLE_MAP = [
  ...DOCX_BLOCK_STYLE_MAP,
  "u => u",
  "highlight[color='yellow'] => mark[data-color='#FFFF00']",
  "highlight[color='green'] => mark[data-color='#00FF00']",
  "highlight[color='cyan'] => mark[data-color='#00FFFF']",
  "highlight[color='magenta'] => mark[data-color='#FF00FF']",
  "highlight[color='red'] => mark[data-color='#FF0000']",
  "highlight[color='blue'] => mark[data-color='#0000FF']",
  "highlight[color='darkBlue'] => mark[data-color='#00008B']",
  "highlight[color='darkCyan'] => mark[data-color='#008B8B']",
  "highlight[color='darkGreen'] => mark[data-color='#006400']",
  "highlight[color='darkMagenta'] => mark[data-color='#8B008B']",
  "highlight[color='darkRed'] => mark[data-color='#8B0000']",
  "highlight[color='darkYellow'] => mark[data-color='#808000']",
  "highlight[color='darkGray'] => mark[data-color='#A9A9A9']",
  "highlight[color='lightGray'] => mark[data-color='#D3D3D3']",
  "highlight[color='black'] => mark[data-color='#000000']",
  "highlight => mark",
];

// Compare with the editor's supported font catalog, not document.fonts.check
// (which also returns true when the requested font silently falls back).
function hasUnsupportedFont(html: string, fonts: readonly Pick<FontDescriptor, "family">[]) {
  if (!html.includes("font-family:")) return false;
  const normalize = (value: string) => primaryToken(value).toLowerCase();
  const supported = new Set([
    ...Object.keys(FONT_STACK),
    ...Object.values(FONT_STACK).flatMap((stack) => stack.split(",")),
    ...fonts.map(({ family }) => family),
  ].map(normalize));
  const doc = new DOMParser().parseFromString(html, "text/html");
  return Array.from(doc.querySelectorAll<HTMLElement>('[style*="font-family"]'))
    .some((element) => {
      const family = normalize(element.style.fontFamily);
      return Boolean(family && element.textContent?.trim() && !supported.has(family));
    });
}

export async function prepareDocxImport(
  original: ArrayBuffer,
  withComments = true,
  fonts: readonly Pick<FontDescriptor, "family">[] = getRegisteredFonts(),
) {
  const skipped = new Set<DocxSkippedContent>();
  const archive = await (await import("jszip")).default.loadAsync(
    original,
  );
  const documentXml = await archive.file("word/document.xml")?.async("string");
  if (!documentXml) throw new Error("Missing Word document body");
  const document = new DOMParser().parseFromString(documentXml, "application/xml");
  if (document.getElementsByTagName("parsererror").length)
    throw new Error("Invalid Word document body");
  const fidelity = await prepareDocxFidelity(archive, document);
  if (fidelity.layoutLimited) skipped.add("unsupported page layout");
  if (fidelity.trackedChanges) skipped.add("revision history (final text kept)");
  if (
    withComments && archive.file(/^word\/vbaProject\.bin$/i).length
  )
    skipped.add("macros");
  const prepared = withComments
    ? await (
        await import("./docx-comments")
      ).prepareDocxCommentMarkers(archive, document)
    : null;
  let arrayBuffer = original;
  if (prepared || fidelity.changed) {
    archive.file("word/document.xml", new XMLSerializer().serializeToString(document), { compression: "STORE" });
    arrayBuffer = await archive.generateAsync({ type: "arraybuffer", compression: "DEFLATE", compressionOptions: { level: 1 } });
  }
  const { default: mammoth } = await import("mammoth");

  const { value: extractedHtml, messages } =
    await mammoth.convertToHtml(
      { arrayBuffer },
      {
        styleMap: DOCX_STYLE_MAP,
        // Off by default. Empty paragraphs must survive for the
        // spacing pass below to line up one-to-one with the w:p
        // elements — and a blank line the author typed is content.
        ignoreEmptyParagraphs: false,
        convertImage: (mammoth as any).images.inline(
          async (element: any) => {
            try {
              const buffer = await element.read("base64");
              return {
                src: `data:${element.contentType};base64,${buffer}`,
              };
            } catch (error) {
              skipped.add("images");
              throw error;
            }
          },
        ),
      },
    );
  for (const { message } of messages) {
    // Only surface known omissions, not Mammoth's advisory
    // messages about styling or content it successfully rendered.
    if (
      /^An unrecognised element was ignored: (?:o:OLEObject|w:altChunk|w:control|a:audioFile|a:videoFile)$/.test(
        message,
      )
    )
      skipped.add("embedded objects");
    if (
      message === "Could not find image file for a:blip element" ||
      message ===
        "A v:imagedata element without a relationship ID was ignored"
    )
      skipped.add("images");
  }

  // Mammoth is a semantic converter and drops w:spacing entirely,
  // so the spacing is read from the same buffer and zipped back on.
  const spacedHtml = await readDocxSpacingFromArchive(
    arrayBuffer,
    extractedHtml,
    archive,
    document,
  );

  const html = fidelity.restoreHtml(spacedHtml);
  if (hasUnsupportedFont(html, fonts)) skipped.add("unsupported fonts");
  return { html, prepared, skipped };
}

export async function applyDocxImport(
  editor: Editor,
  { html, prepared, skipped }: Awaited<ReturnType<typeof prepareDocxImport>>,
  ipfsImageUploadFn?: (file: File) => Promise<IpfsImageUploadResponse>,
  getTarget = (): Editor | null => editor,
) {
  let ranges: ReturnType<
    NonNullable<typeof prepared>["stripMarkers"]
  > = [];
  let target: Editor = editor;
  const imported = await handleMarkdownContent(
    editor.view,
    html,
    ipfsImageUploadFn,
    {
      resolveView: () => {
        const live = getTarget();
        if (!live) return null;
        target = live;
        return live.view;
      },
      preserveEmptyParagraphs: true,
      preserveLiteralText: true,
      beforeDispatch: prepared
        ? (tr) => {
            ranges = prepared.stripMarkers(tr);
          }
        : undefined,
    },
  );
  if (!imported) return null;
  const type = ranges.length
    ? ySyncPluginKey.getState(target.state)?.type
    : undefined;
  const tabId = type?.doc
    ? [...type.doc.share.entries()].find(([, fragment]) =>
        Object.is(fragment, type),
      )?.[0]
    : undefined;
  const comments = tabId
    ? ranges.flatMap(({ from, to, ...comment }) => {
        const anchor = createCommentAnchorFromEditor(
          target,
          from,
          to,
        );
        return anchor
          ? [
              {
                ...comment,
                tabId,
                anchorFrom: fromUint8Array(
                  encodeRelativePosition(anchor.anchorFrom),
                ),
                anchorTo: fromUint8Array(
                  encodeRelativePosition(anchor.anchorTo),
                ),
              },
            ]
          : [];
      })
    : [];
  return { comments, skipped: [...skipped] };
}

declare module "@tiptap/core" {
  interface Commands {
    uploadDocxFile: {
      /**
       * Import a DOCX file and insert its content into the editor.
       * Automatically handles embedded images via IPFS secure image upload.
       */
      uploadDocxFile: (
        ipfsImageUploadFn?: (file: File) => Promise<IpfsImageUploadResponse>,
        onError?: (error: string) => void,
        onDocxImport?: DocxImportCallback,
        resolveEditor?: () => Editor | null | undefined,
      ) => any;
    };
  }
}

export const DocxFileHandler = Extension.create({
  name: "docxFileHandler",

  addCommands() {
    return {
      uploadDocxFile:
        (
          ipfsImageUploadFn?: (file: File) => Promise<IpfsImageUploadResponse>,
          onError?: (error: string) => void,
          onDocxImport?: DocxImportCallback,
          resolveEditor?: () => Editor | null | undefined,
        ) =>
        async ({ view }: { view: any }) => {
          const originalEditor = this.editor;
          const originalTab = ySyncPluginKey.getState(view.state)?.type;
          const getTarget = () => {
            const candidate = resolveEditor ? resolveEditor() : originalEditor;
            if (!candidate || candidate.isDestroyed || !candidate.isEditable)
              return null;
            return candidate === originalEditor ||
              (originalTab &&
                ySyncPluginKey.getState(candidate.state)?.type === originalTab)
              ? candidate
              : null;
          };
          const unavailable =
            "The destination tab changed. Open it and try importing again.";
          const input = document.createElement("input");
          input.type = "file";
          input.accept =
            ".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document";

          input.onchange = async (event: any) => {
            const files = event.target.files;
            if (!files || files.length === 0) return;

            const file = files[0];

            // Validate extension
            const isDocx =
              file.type ===
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
              file.name.endsWith(".docx");

            if (!isDocx) {
              const errMsg = `Oops! That file type isn't supported. Give it another go with a .docx file.`;
              onError?.(errMsg);
              throw new Error(errMsg);
            }

            const loadingEditor = getTarget();
            if (!loadingEditor) {
              onError?.(unavailable);
              return;
            }
            const { showLoader, removeLoader } = inlineLoader(
              loadingEditor,
              "Importing DOCX file ...",
            );
            const loader = showLoader();

            // Show warning loader only for files larger than 10MB
            let warningLoader: HTMLDivElement | null = null;
            let removeWarningLoader: ((div?: HTMLDivElement) => void) | null =
              null;

            if (file.size > 10 * 1024 * 1024) {
              // 10MB in bytes
              const warningLoaderData = inlineLoader(
                loadingEditor,
                "Importing large file… this may take a while",
              );
              warningLoader = warningLoaderData.showLoader() as HTMLDivElement;
              removeWarningLoader = warningLoaderData.removeLoader;
            }

            try {
              const original = await file.arrayBuffer();
              const result = await applyDocxImport(
                loadingEditor,
                await prepareDocxImport(original, Boolean(onDocxImport)),
                ipfsImageUploadFn,
                getTarget,
              );
              if (!result) {
                onError?.(
                  getTarget()
                    ? "No content could be added from this Word file."
                    : unavailable,
                );
                return;
              }
              const { comments, skipped } = result;
              if (skipped.length)
                onDocxImport?.(comments.length ? comments : undefined, skipped);
              else if (comments.length) onDocxImport?.(comments);
              else onDocxImport?.();
            } catch (err: any) {
              console.error(err);
              onError?.("Error importing DOCX file");
            } finally {
              if (loader || !loadingEditor.isDestroyed) removeLoader(loader);
              if (warningLoader && removeWarningLoader) {
                removeWarningLoader(warningLoader);
              }
            }
          };

          input.click();
          return true;
        },
    };
  },
});
