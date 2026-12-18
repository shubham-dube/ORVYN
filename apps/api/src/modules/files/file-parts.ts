import type { Part } from '../ai/ai.service';

/** A file as FilesService.read returns it. */
export interface ReadFile {
  name: string;
  mime: string;
  bytes: Uint8Array;
}

/** Files whose words can be sent as plain text (Drop reads these; Library keeps to text/plain). */
export const TEXT_LIKE = (mime: string): boolean =>
  mime.startsWith('text/') ||
  [
    'application/json',
    'application/xml',
    'application/x-yaml',
    'application/yaml',
    'application/csv',
  ].includes(mime);

/**
 * How a file is shown to the model (shared by Library and Drop, spec 0028 §C): its name and type, then the image
 * itself, the PDF itself (the model reads it), or the start of a text file. Anything else is the name only.
 * `readable` says whether the model got more than the name.
 */
export function fileParts(
  f: ReadFile,
  o: { maxText: number; isText?: (mime: string) => boolean },
): { parts: Part[]; readable: boolean } {
  const parts: Part[] = [{ type: 'text', text: `File: ${f.name} (${f.mime})` }];
  const isText = o.isText ?? ((m: string) => m === 'text/plain');
  if (f.mime.startsWith('image/') || f.mime === 'application/pdf') {
    const dataUrl = `data:${f.mime};base64,${Buffer.from(f.bytes).toString('base64')}`;
    parts.push(
      f.mime === 'application/pdf'
        ? { type: 'file', name: f.name, dataUrl }
        : { type: 'image', name: f.name, dataUrl },
    );
    return { parts, readable: true };
  }
  if (isText(f.mime)) {
    parts.push({ type: 'text', text: Buffer.from(f.bytes).toString('utf8').slice(0, o.maxText) });
    return { parts, readable: true };
  }
  return { parts, readable: false };
}
