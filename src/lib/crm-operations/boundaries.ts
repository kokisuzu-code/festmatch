import { aiOutputSchema } from "./model";
/** Bound public JSON requests even if a client omits Content-Length. */
export async function readBoundedJson(
  request: Request,
  maxBytes = 16000,
): Promise<unknown> {
  if (Number(request.headers.get("content-length") ?? 0) > maxBytes)
    throw Error("入力が長すぎます。");
  const reader = request.body?.getReader();
  if (!reader) throw Error("入力内容をご確認ください。");
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) {
        await reader.cancel();
        throw Error("入力が長すぎます。");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.length;
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}
export function validateAiResponse(
  response: unknown,
  allowedVendorIds: string[],
) {
  if (!response || typeof response !== "object")
    throw Error("AIの出力形式が不正です。");
  const r = response as {
    status?: string;
    output?: { content?: { type?: string; text?: string }[] }[];
  };
  if (r.status !== "completed" || !Array.isArray(r.output))
    throw Error("生成が完了しませんでした。");
  const text = r.output
    .flatMap((x) => x.content ?? [])
    .filter((x) => x.type === "output_text")
    .map((x) => x.text ?? "")
    .join("");
  const output = aiOutputSchema.parse(JSON.parse(text));
  if (output.vendor_ids.some((id) => !allowedVendorIds.includes(id)))
    throw Error("候補にないベンダーが含まれたため、結果を採用しませんでした。");
  return output;
}
