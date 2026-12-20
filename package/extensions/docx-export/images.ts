import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { ImageRun, type IImageOptions } from 'docx';

const IMAGE_TIMEOUT_MS = 15_000;

export const isDocxImage = (node: ProseMirrorNode) =>
  node.type.name === 'image' ||
  (node.type.name === 'resizableMedia' &&
    ['img', 'secure-img'].includes(node.attrs['media-type']));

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
  let blob: Blob;
  if (/^data:image\//i.test(src)) {
    // Secure media is already decrypted into a base64 data URL. Decode it
    // locally: an ordinary fetch would be rejected by the host connect-src.
    const header = /^data:(image\/[^;,]+);base64,/i.exec(src);
    if (!header) return;
    const data = Uint8Array.from(atob(src.slice(header[0].length)), (byte) =>
      byte.charCodeAt(0),
    );
    blob = new Blob([data], { type: header[1] });
  } else {
    const response = await fetch(src, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS),
    });
    if (!response.ok) return;
    blob = await response.blob();
  }
  if (!blob.type.startsWith('image/')) return;
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const { naturalWidth: width, naturalHeight: height } = image;
    if (!width || !height) return;
    const type = rasterTypes[blob.type as keyof typeof rasterTypes] as
      | RasterType
      | undefined;
    if (type) return { data: await blob.arrayBuffer(), type, width, height };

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
    URL.revokeObjectURL(url);
  }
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
  const alt = String(node.attrs.alt || '');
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
  read: (src: string) => Promise<ImageBytes | undefined> = readImage,
) {
  const embedded = new Map<ProseMirrorNode, ImageBytes>();
  const sources = new Map<string, ProseMirrorNode[]>();
  for (const doc of docs) {
    doc.descendants((node) => {
      const src = node.attrs.src;
      if (!isDocxImage(node) || typeof src !== 'string' || !src) return;
      // Only the existing secure-media resolver may read private images.
      if (
        node.attrs['media-type'] === 'secure-img' &&
        !src.startsWith('data:image/')
      )
        return;
      const nodes = sources.get(src);
      if (nodes) nodes.push(node);
      else sources.set(src, [node]);
    });
  }

  // Avoid opening every image in a large export at once.
  const queue = sources.entries();
  const loadNext = async () => {
    for (const [src, nodes] of queue) {
      const image = await read(src).catch(() => undefined);
      if (image) for (const node of nodes) embedded.set(node, image);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(4, sources.size) }, loadNext),
  );
  return embedded;
}
