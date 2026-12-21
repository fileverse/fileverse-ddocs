import type { Attrs } from '@tiptap/pm/model';
import { toByteArray } from 'base64-js';
import type { DdocProps } from '../types';
import { decryptImage } from './security';

type SecureImageFetchers = Pick<
  DdocProps,
  'ipfsImageFetchFn' | 'fetchV1ImageFn'
>;

export async function readSecureImage(
  attrs: Attrs,
  { ipfsImageFetchFn, fetchV1ImageFn }: SecureImageFetchers,
) {
  const { version, mimeType, ipfsHash } = attrs;
  const type = typeof mimeType === 'string' && mimeType ? mimeType : 'image/jpeg';
  if (version == '2' && ipfsImageFetchFn) {
    const { encryptionKey, ipfsUrl, nonce, authTag } = attrs;
    const { file, url } = await ipfsImageFetchFn({
      encryptionKey,
      ipfsUrl,
      nonce,
      ipfsHash,
      mimeType,
      authTag,
    });
    try {
      // The decrypted file may have no MIME type.
      return { data: await file.arrayBuffer(), mimeType: type };
    } finally {
      if (url.startsWith('blob:')) URL.revokeObjectURL(url);
    }
  }

  const { url, encryptedKey, iv, privateKey } = attrs;
  if (!url || !encryptedKey || !iv || !privateKey) return;
  const imageBuffer = await fetchV1ImageFn?.(url);
  if (!imageBuffer) return;
  const data = await decryptImage({
    encryptedKey,
    iv,
    privateKey: new Uint8Array(toByteArray(privateKey)).buffer,
    imageBuffer,
  });
  if (data) return { data, mimeType: type };
}
