/** The original attachment, including every byte after the last PDF object.
 * The prefix is part of the digest input, never a separate digest. */
export const PDF_POSITION_FORMAT = 'openreader-pdf-v1';

export async function pdfDocumentId(bytes: AsyncIterable<Uint8Array>, sha256: {
  update(bytes: Uint8Array): void;
  hex(): string;
}): Promise<string> {
  sha256.update(new TextEncoder().encode(PDF_POSITION_FORMAT + '\n'));
  for await (const part of bytes) sha256.update(part);
  return 'sha256:' + sha256.hex();
}

/** Legacy phone locators identify the opening page of a Block. Their last
 * number belongs to PDFKit or the phone's layout, never to a Zotero list. */
export function pdfLocator(locator: string): { page: number; blockStart: boolean } | null {
  const match = /^pdf:(?:page:(0|[1-9]\d*)|(?:1|sdt):(0|[1-9]\d*):(0|[1-9]\d*))$/.exec(locator);
  if (!match) return null;
  const page = Number(match[1] ?? match[2]);
  if (!Number.isSafeInteger(page) || (match[3] && !Number.isSafeInteger(Number(match[3])))) return null;
  return { page, blockStart: match[1] === undefined };
}
