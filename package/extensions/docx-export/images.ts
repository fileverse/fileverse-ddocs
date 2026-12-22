import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { ImageRun, type IImageOptions } from 'docx';
import { readSecureImage } from '../../utils/read-secure-image';
import { renderMermaid } from '../code-block/render-mermaid-html';

const IMAGE_TIMEOUT_MS = 15_000;

export const isDocxImage = (node: ProseMirrorNode) =>
  node.type.name === 'image' ||
  (node.type.name === 'resizableMedia' &&
    ['img', 'secure-img'].includes(node.attrs['media-type']));

export const isDocxMermaid = (node: ProseMirrorNode) =>
  node.type.name === 'codeBlock' && node.attrs.language === 'mermaid';

const rasterTypes = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
} as const;

type RasterType = (typeof rasterTypes)[keyof typeof rasterTypes];
type ImageBytes = {
  data: ArrayBuffer;
  type: RasterType;
  width: number;
  height: number;
};

async function readImage(src: string): Promise<ImageBytes | undefined> {
  if (!/^(?:https?:|blob:|data:image\/)/i.test(src)) return;
  if (/^data:image\//i.test(src)) {
    // Decode embedded data URLs locally, outside the host's fetch policy.
    const header = /^data:(image\/[^;,]+);base64,/i.exec(src);
    if (!header) return;
    const data = Uint8Array.from(atob(src.slice(header[0].length)), (byte) =>
      byte.charCodeAt(0),
    );
    return decodeImage(new Blob([data], { type: header[1] }), data.buffer);
  }
  const response = await fetch(src, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS),
  });
  if (!response.ok) return;
  return decodeImage(await response.blob());
}

async function decodeImage(
  blob: Blob,
  data?: ArrayBuffer,
  source?: string,
): Promise<ImageBytes | undefined> {
  if (!blob.type.startsWith('image/')) return;
  const url = source ?? URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const { naturalWidth: width, naturalHeight: height } = image;
    if (!width || !height) return;
    const type = rasterTypes[blob.type as keyof typeof rasterTypes] as
      | RasterType
      | undefined;
    if (type)
      return { data: data ?? (await blob.arrayBuffer()), type, width, height };

    // Word/Google Docs cannot reliably display browser-only formats such
    // as WebP. Rasterize those locally rather than linking to the source.
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 2048 / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const png = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/png'),
    );
    if (png)
      return { data: await png.arrayBuffer(), type: 'png', width, height };
  } finally {
    if (!source) URL.revokeObjectURL(url);
  }
}

async function renderDiagram(source: string): Promise<ImageBytes | undefined> {
  const { svg } = await renderMermaid(
    `mermaid-docx-${crypto.randomUUID()}`,
    source,
  );
  const root = new DOMParser().parseFromString(svg, 'image/svg+xml')
    .documentElement as unknown as SVGSVGElement;
  if (root.localName !== 'svg') return;
  const [, , width, height] = (root.getAttribute('viewBox') ?? '')
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (![width, height].every((value) => Number.isFinite(value) && value > 0))
    return;

  // Mermaid's SVG uses percentage sizing and may contain HTML labels.
  // A self-contained data URL keeps those labels origin-clean on canvas.
  const scale = Math.min(2, 2048 / Math.max(width, height));
  root.setAttribute('width', String(Math.max(1, Math.round(width * scale))));
  root.setAttribute('height', String(Math.max(1, Math.round(height * scale))));
  root.style.removeProperty('max-width');
  const markup = new XMLSerializer().serializeToString(root);
  const blob = new Blob([markup], { type: 'image/svg+xml' });
  const image = await decodeImage(
    blob,
    undefined,
    `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`,
  );
  return image && { ...image, width, height };
}

export function imageRunFor(
  node: ProseMirrorNode,
  image: ImageBytes,
  contentWidth: number,
) {
  const width = String(node.attrs.width ?? '');
  const percent = width.endsWith('%');
  const requestedWidth = percent
    ? (parseFloat(width) / 100) * contentWidth
    : parseFloat(width);
  // The editor's intrinsic-size frame doesn't upscale responsive images.
  const targetWidth = Math.max(
    1,
    Math.min(
      contentWidth,
      percent ? image.width : Infinity,
      Number.isFinite(requestedWidth) && requestedWidth > 0
        ? requestedWidth
        : image.width,
    ),
  );
  const alt = String(
    node.attrs.alt || (isDocxMermaid(node) ? 'Mermaid diagram' : ''),
  );
  return new ImageRun({
    type: image.type,
    data: image.data,
    transformation: {
      width: targetWidth,
      height: Math.max(1, (image.height * targetWidth) / image.width),
    },
    altText: { name: alt || 'Image', title: alt, description: alt },
  } satisfies IImageOptions);
}

export async function collectDocxImages(
  docs: readonly ProseMirrorNode[],
  {
    read = readImage,
    ...fetchers
  }: Parameters<typeof readSecureImage>[1] & { read?: typeof readImage } = {},
) {
  const embedded = new Map<ProseMirrorNode, ImageBytes>();
  const sources = new Map<string, ProseMirrorNode[]>();
  const diagrams = new Map<string, ProseMirrorNode[]>();
  const jobs: {
    nodes: ProseMirrorNode[];
    read: () => Promise<ImageBytes | undefined>;
  }[] = [];
  for (const doc of docs) {
    doc.descendants((node) => {
      if (isDocxMermaid(node)) {
        const source = node.textContent;
        if (!source.trim()) return;
        const nodes = diagrams.get(source);
        if (nodes) nodes.push(node);
        else diagrams.set(source, [node]);
        return;
      }
      if (!isDocxImage(node)) return;
      const src = node.attrs.src;
      if (
        node.attrs['media-type'] === 'secure-img' &&
        !(typeof src === 'string' && src.startsWith('data:image/'))
      ) {
        jobs.push({
          nodes: [node],
          read: async () => {
            const image = await readSecureImage(node.attrs, fetchers);
            if (!image) return;
            const { data, mimeType } = image;
            return decodeImage(new Blob([data], { type: mimeType }), data);
          },
        });
        return;
      }
      if (typeof src !== 'string' || !src) return;
      const nodes = sources.get(src);
      if (nodes) nodes.push(node);
      else sources.set(src, [node]);
    });
  }
  for (const [src, nodes] of sources) {
    jobs.push({ nodes, read: async () => read(src) });
  }

  for (const [source, nodes] of diagrams) {
    jobs.push({ nodes, read: () => renderDiagram(source) });
  }

  // Avoid opening every image in a large export at once.
  const queue = jobs.values();
  const loadNext = async () => {
    for (const job of queue) {
      const image = await job.read().catch(() => undefined);
      if (image) for (const node of job.nodes) embedded.set(node, image);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, jobs.length) }, loadNext));
  return embedded;
}
