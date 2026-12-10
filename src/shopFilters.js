export const PAGE_RANGES = [
  { label: "10 pages", min: 10, max: 10 },
  { label: "20–40", min: 20, max: 40 },
  { label: "40–60", min: 40, max: 60 },
  { label: "60–80", min: 60, max: 80 },
  { label: "80+", min: 80, max: Infinity },
];

export function shopFilterOptions(products) {
  const values = (key) => [...new Set(products.flatMap((product) => product[key] || []))]
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b));
  return {
    cover: values("cover"),
    paper: values("paper"),
    pages: PAGE_RANGES.filter((range) => products.some((product) => (product.pages || []).some((page) => {
      const count = Number(page);
      return count >= range.min && count <= range.max;
    }))),
  };
}

export function matchesShopFilters(product, filters) {
  if (filters.tier && filters.tier !== "All" && product.tier !== filters.tier) return false;
  if (filters.cover?.length && !filters.cover.some((value) => product.cover?.includes(value))) return false;
  if (filters.paper?.length && !filters.paper.some((value) => product.paper?.includes(value))) return false;
  if (filters.pages?.length && !filters.pages.some((label) => {
    const range = PAGE_RANGES.find((item) => item.label === label);
    return range && (product.pages || []).some((page) => {
      const count = Number(page);
      return count >= range.min && count <= range.max;
    });
  })) return false;
  return true;
}

export function matchesShopSearch(product, query) {
  const terms = String(query || "").trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  const searchable = [
    product.name,
    product.tagline,
    product.tier,
    product.slug,
    ...(product.tags || []),
    ...(product.sizes || []),
    ...(product.cover || []),
    ...(product.paper || []),
    ...(product.pages || []).map((page) => `${page} pages`),
  ].filter(Boolean).join(" ").toLocaleLowerCase();
  return terms.every((term) => searchable.includes(term));
}
