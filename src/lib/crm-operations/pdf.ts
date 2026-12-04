import type { DocumentSnapshot } from "./model";
import { drawInvoice } from "../../app/admin/crm/invoice-document";
export function imagesPdf(
  images: { bytes: Uint8Array; width: number; height: number }[],
) {
  if (!images.length || images.length > 100)
    throw Error("PDFのページ数を確認してください。");
  const enc = new TextEncoder(),
    chunks: Uint8Array[] = [],
    offsets = [0];
  let size = 0;
  const add = (v: string | Uint8Array) => {
    const b = typeof v === "string" ? enc.encode(v) : v;
    chunks.push(b);
    size += b.length;
  };
  const obj = (id: number, body: string) => {
    offsets[id] = size;
    add(`${id} 0 obj\n${body}\nendobj\n`);
  };
  add("%PDF-1.4\n");
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(
    2,
    `<< /Type /Pages /Kids [${images.map((_, i) => 3 + i * 3 + " 0 R").join(" ")}] /Count ${images.length} >>`,
  );
  for (const [i, img] of images.entries()) {
    if (img.bytes[0] !== 255 || img.bytes[1] !== 216)
      throw Error("Invalid JPEG");
    const p = 3 + i * 3;
    obj(
      p,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im0 ${p + 1} 0 R >> >> /Contents ${p + 2} 0 R >>`,
    );
    offsets[p + 1] = size;
    add(
      `${p + 1} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.bytes.length} >>\nstream\n`,
    );
    add(img.bytes);
    add("\nendstream\nendobj\n");
    const draw = "q\n595.28 0 0 841.89 0 0 cm\n/Im0 Do\nQ\n";
    obj(
      p + 2,
      `<< /Length ${enc.encode(draw).length} >>\nstream\n${draw}endstream`,
    );
  }
  const xref = size,
    n = 3 + images.length * 3;
  add(`xref\n0 ${n}\n0000000000 65535 f \n`);
  for (let i = 1; i < n; i++)
    add(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  add(`trailer\n<< /Size ${n} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}
export async function renderDocumentPdf(d: DocumentSnapshot) {
  await document.fonts.ready;
  const pages: HTMLCanvasElement[] = [];
  let canvas: HTMLCanvasElement,
    ctx: CanvasRenderingContext2D,
    y = 0;
  const page = () => {
    canvas = document.createElement("canvas");
    canvas.width = 1588;
    canvas.height = 2246;
    ctx = canvas.getContext("2d")!;
    if (!ctx) throw Error("PDF描画に対応していません。");
    ctx.scale(2, 2);
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, 794, 1123);
    pages.push(canvas);
    ctx.fillStyle = "#205749";
    ctx.font = "600 16px sans-serif";
    ctx.fillText("FestMatch", 48, 48);
    ctx.fillStyle = "#333";
    ctx.font = "11px sans-serif";
    ctx.fillText(d.issued + " 作成 / " + pages.length, 540, 48);
    y = 88;
  };
  const text = (value: string, size = 14, bold = false) => {
    ctx.font = `${bold ? 600 : 400} ${size}px "Noto Sans CJK JP", "Noto Sans JP", Meiryo, sans-serif`;
    ctx.fillStyle = "#26332e";
    let line = "";
    for (const ch of value) {
      if (ch === "\n" || ctx.measureText(line + ch).width > 698) {
        if (y > 1030) {
          page();
          ctx.font = `${bold ? 600 : 400} ${size}px sans-serif`;
        }
        ctx.fillText(line, 48, y);
        y += size * 1.65;
        line = ch === "\n" ? "" : ch;
      } else line += ch;
    }
    if (y > 1030) {
      page();
      ctx.font = `${bold ? 600 : 400} ${size}px sans-serif`;
    }
    ctx.fillText(line, 48, y);
    y += size * 1.65 + 8;
  };
  page();
  if (d.invoice) {
    drawInvoice(ctx!, d.invoice);
    if (d.lines.length) {
      page();
      text("請求明細・算定条件", 22, true);
      text("請求書番号：" + d.invoice.number);
      for (const line of d.lines) text(line);
    }
  } else {
    text(d.title, 26, true);
    text(d.recipient + " 御中", 18, true);
    text("イベント：" + d.event);
    text("開催日：" + d.date);
    text("開催場所：" + d.venue);
    for (const line of d.lines) text(line);
  }
  for (const v of d.vendors ?? []) {
    page();
    text(v.name + " / ベンダーID " + v.number, 22, true);
    text("ジャンル：" + v.genre);
    text("回答状況：" + v.response);
    text("金額：" + v.amount, 16, true);
    text("メニュー\n" + (v.menu || "未登録"));
    text("出店条件\n" + (v.conditions || "個別確認"));
    for (const id of v.photos) {
      try {
        const r = await fetch(
          "/api/admin/crm/mail-attachments?id=" + encodeURIComponent(id),
        );
        if (!r.ok) throw Error("Image unavailable");
        const blob = await r.blob();
        const url = URL.createObjectURL(blob);
        try {
          const img = new Image();
          img.src = url;
          await img.decode();
          const scale = Math.min(698 / img.width, 230 / img.height);
          if (y + img.height * scale > 1030) page();
          ctx!.drawImage(img, 48, y, img.width * scale, img.height * scale);
          y += img.height * scale + 18;
        } finally {
          URL.revokeObjectURL(url);
        }
      } catch {
        text("画像は取得できませんでした。");
      }
    }
  }
  const images = [];
  for (const c of pages) {
    const blob = await new Promise<Blob>((resolve, reject) =>
      c.toBlob(
        (b) => (b ? resolve(b) : reject(Error("PDF生成に失敗しました。"))),
        "image/jpeg",
        0.88,
      ),
    );
    images.push({
      bytes: new Uint8Array(await blob.arrayBuffer()),
      width: c.width,
      height: c.height,
    });
  }
  const bytes = imagesPdf(images);
  if (bytes.length > 5242880)
    throw Error("PDFが5MBを超えました。画像や候補数を減らしてください。");
  return new Blob([bytes as Uint8Array<ArrayBuffer>], {
    type: "application/pdf",
  });
}
