export type MimePart = {
  partId?: string;
  mimeType?: string;
  filename?: string;
  body?: { size?: number; attachmentId?: string; data?: string };
  parts?: MimePart[];
};
export function receivedFileMetadata(part: MimePart) {
  const result: {
    part_id: string;
    gmail_attachment_id: string | null;
    name: string;
    mime: string;
    size: number;
  }[] = [];
  const visit = (p: MimePart, path: string) => {
    if (p.filename)
      result.push({
        part_id: p.partId ?? path,
        gmail_attachment_id: p.body?.attachmentId ?? null,
        name: p.filename.replace(/[\r\n\x00-\x1f/\\]/g, "_").slice(0, 160),
        mime: (p.mimeType ?? "application/octet-stream").slice(0, 160),
        size: Math.max(0, Math.min(2147483647, p.body?.size ?? 0)),
      });
    (p.parts ?? []).forEach((x, i) => visit(x, path + "." + i));
  };
  visit(part, "0");
  return result.slice(0, 100);
}
export function findMimePart(
  p: MimePart,
  id: string,
  path = "0",
): MimePart | undefined {
  if ((p.partId ?? path) === id) return p;
  for (const [i, child] of (p.parts ?? []).entries()) {
    const found = findMimePart(child, id, path + "." + i);
    if (found) return found;
  }
}
