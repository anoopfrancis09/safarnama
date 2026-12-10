// Shared Shopify variant matching and pricing for product, Studio and cart.
export function matchesProductOption(optionName, names) {
  const name = String(optionName).toLowerCase();
  // "Page Quality" describes paper, not a numeric page count.
  if (names.includes("page") && /paper|quality/.test(name)) return false;
  return names.some((candidate) => name.includes(candidate));
}

export function formatCurrency(amount, currency = "AUD") {
  if (!Number.isFinite(amount)) return "Price unavailable";
  return new Intl.NumberFormat("en-AU", {
    style: "currency",
    currency,
    maximumFractionDigits: amount % 1 === 0 ? 0 : 2,
  }).format(amount);
}

export function getDefaultProductSelection(product) {
  const variants = (product.variants || []).filter((variant) => Number.isFinite(variant.price));
  const cheapest = [...variants].sort((a, b) => Number(b.availableForSale) - Number(a.availableForSale) || a.price - b.price)[0];
  const valueFor = (names) => cheapest?.selectedOptions.find((option) => matchesProductOption(option.name, names))?.value;
  const pageValue = valueFor(["page"]);
  return {
    size: valueFor(["size"]) || product.sizes[0],
    pages: pageValue ? Number.parseInt(pageValue.match(/\d+/)?.[0], 10) : product.pages[0],
    cover: valueFor(["cover", "material"]) || product.cover[0],
    paper: valueFor(["paper", "quality"]) || product.paper[0],
  };
}

export function normalizeOption(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
}

export function optionMatches(selectedOption, names, value) {
  if (!value) return false;
  const optionName = selectedOption.name.toLowerCase();
  if (!matchesProductOption(optionName, names)) return false;
  if (names.includes("page")) {
    return Number.parseInt(String(selectedOption.value).match(/\d+/)?.[0], 10) === Number(value);
  }
  return normalizeOption(selectedOption.value) === normalizeOption(value);
}

export function findMatchingVariant(product, selections) {
  const variants = product.variants || [];
  if (!variants.length) return null;

  const desiredOptions = [
    { names: ["size"], value: selections.size },
    { names: ["page"], value: selections.pages },
    { names: ["cover", "material"], value: selections.cover },
    { names: ["paper", "quality"], value: selections.paper },
  ];
  // Only Shopify options affect price; never substitute a partially matching variant.
  const candidates = variants.filter((variant) => Number.isFinite(variant.price) &&
    desiredOptions.every((desired) => {
      const option = variant.selectedOptions.find((option) => matchesProductOption(option.name, desired.names));
      return !option || optionMatches(option, desired.names, desired.value);
    }));
  return candidates.sort((a, b) => Number(b.availableForSale) - Number(a.availableForSale) || a.price - b.price)[0] || null;
}
