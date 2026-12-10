export function trimSizePoints(size) {
  const match = String(size || "").match(/(\d+(?:\.\d+)?)\s*[×xX]\s*(\d+(?:\.\d+)?)\s*(in|inch|inches|cm|mm)?/i);
  if (!match) throw new Error("Choose a book size before exporting the PDF.");
  const multiplier = /^cm$/i.test(match[3]) ? 72 / 2.54 : /^mm$/i.test(match[3]) ? 72 / 25.4 : 72;
  return { width: Number(match[1]) * multiplier, height: Number(match[2]) * multiplier };
}

export function interiorPageCount(pages) {
  const count = Number.parseInt(String(pages || ""), 10);
  if (!Number.isInteger(count) || count < 2 || count % 2) throw new Error("Choose an even page count before exporting the PDF.");
  return count;
}

export function physicalPageCount(spreads) {
  return spreads.reduce((count, spread) => count + (spread.layout === "cover" || spread.layout === "back-cover" ? 1 : 2), 0);
}
