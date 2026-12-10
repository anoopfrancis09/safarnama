import React from "react";
import { downloadStudioPdf } from "../studio/StudioPage.jsx";
import { authenticatedFetch } from "../../auth.js";

const { useEffect, useMemo, useState } = React;

function resolveApiBaseUrl(rawValue) {
  const configured = (rawValue || "").trim().replace(/\/$/, "");
  if (configured.includes("localhost") && import.meta.env.PROD) return "";
  if (configured) return configured;
  if (import.meta.env.DEV && typeof window !== "undefined" && window.location.hostname === "localhost" && window.location.port && window.location.port !== "3000") {
    return "http://localhost:3000";
  }
  return "";
}

const API_BASE_URL = resolveApiBaseUrl(import.meta.env.VITE_API_BASE_URL);

function apiUrl(path) {
  return `${API_BASE_URL}${path}`;
}

const ORDER_STATUSES = [
  "Order received",
  "Design started",
  "Printing started",
  "Printing finished",
  "Shipped",
  "Delivered",
];

function getOrderProductionStatus(checkout) {
  const status = checkout?.orderStatus || checkout?.metadata?.orderStatus || checkout?.productionStatus;
  return ORDER_STATUSES.includes(status) ? status : ORDER_STATUSES[0];
}

function formatDate(value) {
  if (!value) return "Not available";
  return new Intl.DateTimeFormat("en-AU", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function cleanFileName(value, fallback = "download") {
  return String(value || fallback)
    .replace(/[^a-z0-9._-]+/gi, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase() || fallback;
}

function collectDesignAssets(design) {
  const assets = new Map();
  const add = (photo = {}) => {
    const storagePath = photo.storagePath || photo.path;
    if (!storagePath || assets.has(storagePath)) return;
    assets.set(storagePath, {
      storagePath,
      storageBucket: photo.storageBucket || photo.bucket || "album-photos",
      fileName: photo.fileName || photo.name || storagePath.split("/").pop(),
      contentType: photo.contentType || photo.mimeType || "",
      size: photo.size || photo.sizeBytes || null,
      src: photo.src || "",
    });
  };

  (design?.photoLibrary || []).forEach(add);
  (design?.assets || []).forEach(add);
  (design?.spreads || []).forEach((spread) => {
    (spread.items || []).forEach(add);
  });

  return [...assets.values()];
}

async function getSignedAssetUrl(asset) {
  if (!asset.storagePath) return asset.src;
  const params = new URLSearchParams({
    bucket: asset.storageBucket || "album-photos",
    path: asset.storagePath,
  });
  const response = await authenticatedFetch(apiUrl(`/api/photo-url?${params.toString()}`));
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `Could not create asset URL (${response.status})`);
  }
  return data.signedUrl || asset.src;
}

async function refreshDesignImageUrls(design) {
  const assets = collectDesignAssets(design);
  const urlByPath = new Map();
  await Promise.all(assets.map(async (asset) => {
    const signedUrl = await getSignedAssetUrl(asset);
    urlByPath.set(asset.storagePath, signedUrl);
  }));

  const refreshPhoto = (photo) => {
    const path = photo.storagePath || photo.path;
    return path && urlByPath.has(path) ? { ...photo, src: urlByPath.get(path) } : photo;
  };

  return {
    ...design,
    photoLibrary: (design.photoLibrary || []).map(refreshPhoto),
    spreads: (design.spreads || []).map((spread) => ({
      ...spread,
      items: (spread.items || []).map(refreshPhoto),
    })),
  };
}

function downloadJson(data, fileName) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) ? (0xedb88320 ^ (value >>> 1)) : (value >>> 1);
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let value = 0xffffffff;
  for (let index = 0; index < bytes.length; index += 1) {
    value = CRC32_TABLE[(value ^ bytes[index]) & 0xff] ^ (value >>> 8);
  }
  return (value ^ 0xffffffff) >>> 0;
}

function writeUint16(output, value) {
  output.push(value & 0xff, (value >>> 8) & 0xff);
}

function writeUint32(output, value) {
  output.push(value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff);
}

function dosDateTime(date = new Date()) {
  const year = Math.max(1980, date.getFullYear());
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

function makeUniqueZipName(asset, usedNames) {
  const fallback = asset.storagePath?.split("/").pop() || "album-photo";
  const baseName = cleanFileName(asset.fileName || fallback, "album-photo");
  const dotIndex = baseName.lastIndexOf(".");
  const name = dotIndex > 0 ? baseName.slice(0, dotIndex) : baseName;
  const extension = dotIndex > 0 ? baseName.slice(dotIndex) : "";
  let candidate = baseName;
  let counter = 2;
  while (usedNames.has(candidate)) {
    candidate = `${name}-${counter}${extension}`;
    counter += 1;
  }
  usedNames.add(candidate);
  return candidate;
}

function createZipBlob(files) {
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  const stamp = dosDateTime();

  files.forEach((file) => {
    const nameBytes = encoder.encode(file.name);
    const data = file.bytes;
    const checksum = crc32(data);
    const local = [];

    writeUint32(local, 0x04034b50);
    writeUint16(local, 20);
    writeUint16(local, 0x0800);
    writeUint16(local, 0);
    writeUint16(local, stamp.time);
    writeUint16(local, stamp.date);
    writeUint32(local, checksum);
    writeUint32(local, data.length);
    writeUint32(local, data.length);
    writeUint16(local, nameBytes.length);
    writeUint16(local, 0);

    localParts.push(new Uint8Array(local), nameBytes, data);

    const central = [];
    writeUint32(central, 0x02014b50);
    writeUint16(central, 20);
    writeUint16(central, 20);
    writeUint16(central, 0x0800);
    writeUint16(central, 0);
    writeUint16(central, stamp.time);
    writeUint16(central, stamp.date);
    writeUint32(central, checksum);
    writeUint32(central, data.length);
    writeUint32(central, data.length);
    writeUint16(central, nameBytes.length);
    writeUint16(central, 0);
    writeUint16(central, 0);
    writeUint16(central, 0);
    writeUint16(central, 0);
    writeUint32(central, 0);
    writeUint32(central, offset);

    centralParts.push(new Uint8Array(central), nameBytes);
    offset += local.length + nameBytes.length + data.length;
  });

  const centralOffset = offset;
  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const end = [];
  writeUint32(end, 0x06054b50);
  writeUint16(end, 0);
  writeUint16(end, 0);
  writeUint16(end, files.length);
  writeUint16(end, files.length);
  writeUint32(end, centralSize);
  writeUint32(end, centralOffset);
  writeUint16(end, 0);

  return new Blob([...localParts, ...centralParts, new Uint8Array(end)], { type: "application/zip" });
}

async function downloadAssetsZip(assets, fileName) {
  const usedNames = new Set();
  const files = [];

  for (const asset of assets) {
    const signedUrl = await getSignedAssetUrl(asset);
    const response = await fetch(signedUrl);
    if (!response.ok) throw new Error(`Could not download ${asset.fileName || asset.storagePath}`);
    files.push({
      name: makeUniqueZipName(asset, usedNames),
      bytes: new Uint8Array(await response.arrayBuffer()),
    });
  }

  if (!files.length) throw new Error("No album assets are available to zip.");

  const blob = createZipBlob(files);
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

async function downloadAsset(asset) {
  const signedUrl = await getSignedAssetUrl(asset);
  const response = await fetch(signedUrl);
  if (!response.ok) throw new Error(`Could not download ${asset.fileName || asset.storagePath}`);
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = cleanFileName(asset.fileName || asset.storagePath.split("/").pop(), "album-photo");
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function getCheckoutDesigns(checkout) {
  return (checkout.items || [])
    .flatMap((item) => {
      const jobs = [];
      if (item.albumDesign) {
        jobs.push({
          kind: "customer-design",
          item,
          design: item.albumDesign,
          assets: collectDesignAssets(item.albumDesign),
        });
      }
      if (item.professionalDesignRequest?.requested) {
        jobs.push({
          kind: "team-design",
          item,
          design: {
            cartItemId: item.id,
            projectName: item.professionalDesignRequest.projectName || item.project || "Team design request",
            albumFolder: item.professionalDesignRequest.albumFolder || "",
            assets: item.professionalDesignRequest.assets || [],
            teamDesignRequest: true,
            requestedAt: item.professionalDesignRequest.requestedAt,
          },
          assets: collectDesignAssets(item.professionalDesignRequest),
        });
      }
      return jobs;
    });
}

export function AdminPage({ onSignOut }) {
  const [checkouts, setCheckouts] = useState([]);
  const [assets, setAssets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyAction, setBusyAction] = useState("");

  const stats = useMemo(() => {
    const designs = checkouts.flatMap(getCheckoutDesigns);
    return {
      checkouts: checkouts.length,
      designs: designs.length,
      assets: assets.length,
      paid: checkouts.filter((checkout) => checkout.status === "paid").length,
    };
  }, [assets.length, checkouts]);

  const loadAdminData = async () => {
    setLoading(true);
    setError("");
    try {
      const [checkoutsResponse, assetsResponse] = await Promise.all([
        authenticatedFetch(apiUrl("/api/checkouts")),
        authenticatedFetch(apiUrl("/api/assets")),
      ]);
      const [checkoutsData, assetsData] = await Promise.all([
        checkoutsResponse.json().catch(() => ({})),
        assetsResponse.json().catch(() => ({})),
      ]);
      if (!checkoutsResponse.ok) throw new Error(checkoutsData.error || "Could not load checkouts.");
      if (!assetsResponse.ok) throw new Error(assetsData.error || "Could not load assets.");
      setCheckouts(checkoutsData.checkouts || []);
      setAssets(assetsData.assets || []);
    } catch (err) {
      setError(err.message || "Could not load admin data.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAdminData();
  }, []);

  const handleDownloadPdf = async (checkout, design) => {
    const actionId = `pdf-${checkout.appCartId}-${design.cartItemId || design.projectName}`;
    setBusyAction(actionId);
    setError("");
    try {
      if (design.designPdf?.storagePath) {
        await downloadAsset({
          ...design.designPdf,
          fileName: design.designPdf.fileName || `${cleanFileName(design.projectName || checkout.appOrderId || "album-design", "album-design")}.pdf`,
        });
      } else {
        const refreshed = await refreshDesignImageUrls(design);
        await downloadStudioPdf(refreshed.spreads || [], refreshed.projectName || checkout.appOrderId || "safarnama-album", refreshed.details || {});
      }
    } catch (err) {
      setError(err.message || "Could not create album PDF.");
    } finally {
      setBusyAction("");
    }
  };

  const handleDownloadAllAssets = async (checkout, design) => {
    const designAssets = collectDesignAssets(design);
    const actionId = `assets-${checkout.appCartId}-${design.cartItemId || design.projectName}`;
    setBusyAction(actionId);
    setError("");
    try {
      const zipName = `${cleanFileName(design.projectName || checkout.appOrderId || "album-assets", "album-assets")}-assets.zip`;
      await downloadAssetsZip(designAssets, zipName);
    } catch (err) {
      setError(err.message || "Could not download album assets.");
    } finally {
      setBusyAction("");
    }
  };

  const handleUpdateOrderStatus = async (checkout, status) => {
    const actionId = `status-${checkout.appCartId}`;
    setBusyAction(actionId);
    setError("");
    try {
      const response = await authenticatedFetch(apiUrl("/api/orders"), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          appCartId: checkout.appCartId,
          appOrderId: checkout.appOrderId,
          status,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || `Could not update order status (${response.status})`);
      }

      setCheckouts((current) => current.map((item) => {
        if (item.appCartId !== checkout.appCartId) return item;
        return {
          ...item,
          ...(data.checkout || {}),
          metadata: {
            ...(item.metadata || {}),
            ...(data.checkout?.metadata || {}),
            orderStatus: status,
          },
          orderStatus: status,
        };
      }));
    } catch (err) {
      setError(err.message || "Could not update order status.");
    } finally {
      setBusyAction("");
    }
  };

  return (
    <div className="admin-page">
      <section style={{ padding: "10px 0 28px" }}>
        <div className="container">
          <div className="responsive-row" style={{ display: "flex", justifyContent: "space-between", gap: 24, alignItems: "end", marginBottom: 14 }}>
            <div>
              <h1 className="headline" style={{ margin: "6px 0 0", fontSize: "clamp(28px, 3vw, 44px)" }}>Orders and album files.</h1>
              {/* <p style={{ margin: 0, color: "var(--ink-3)", fontSize: 15, lineHeight: 1.6, maxWidth: 680 }}>
                Review checked-out carts, download production PDFs, and retrieve uploaded image assets from Supabase Storage.
              </p> */}
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button className="btn btn-ghost" onClick={loadAdminData} disabled={loading}>{loading ? "Refreshing..." : "Refresh"}</button>
              <button className="btn btn-ghost" onClick={onSignOut}>Sign out</button>
            </div>
          </div>

          <div className="responsive-cards" style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 10, marginBottom: 12 }}>
            <AdminStat label="Checkouts" value={stats.checkouts} />
            <AdminStat label="Paid" value={stats.paid} />
            <AdminStat label="Album jobs" value={stats.designs} />
            <AdminStat label="Assets tracked" value={stats.assets} />
          </div>

          {error && (
            <div className="fade-in" style={{ marginBottom: 18, padding: "12px 14px", borderRadius: "var(--r-sm)", border: "1px solid rgba(168,87,48,0.25)", background: "rgba(168,87,48,0.08)", color: "var(--rust)", fontSize: 13 }}>
              {error}
            </div>
          )}

          {loading ? (
            <div className="card" style={{ padding: 36, color: "var(--ink-3)" }}>Loading checked-out orders...</div>
          ) : checkouts.length === 0 ? (
            <div className="card" style={{ padding: 44, textAlign: "center" }}>
              <h2 style={{ margin: "0 0 8px", fontSize: 26 }}>No checkouts yet.</h2>
              <p style={{ color: "var(--ink-3)", margin: 0 }}>Checked-out album projects will appear here after Shopify checkout is created.</p>
            </div>
          ) : (
            <AdminOrdersTable
              checkouts={checkouts}
              busyAction={busyAction}
              onDownloadPdf={handleDownloadPdf}
              onDownloadAssets={handleDownloadAllAssets}
              onUpdateStatus={handleUpdateOrderStatus}
            />
          )}
        </div>
      </section>
    </div>
  );
}

function AdminStat({ label, value }) {
  return (
    <div className="card" style={{ padding: "10px 14px", minHeight: 68 }}>
      <div style={{ fontSize: 10, color: "var(--muted)", letterSpacing: 0.06, textTransform: "uppercase", marginBottom: 7, whiteSpace: "nowrap" }}>{label}</div>
      <div style={{ fontSize: 23, lineHeight: 1, letterSpacing: "-0.02em" }}>{value}</div>
    </div>
  );
}

function getAdminOrderRows(checkouts) {
  return checkouts.flatMap((checkout) => {
    const designs = getCheckoutDesigns(checkout);
    const itemCount = (checkout.items || []).reduce((total, item) => total + Number(item.quantity || item.qty || 1), 0);

    if (!designs.length) {
      return [{
        key: `${checkout.appCartId}-empty`,
        checkout,
        item: null,
        design: null,
        designAssets: [],
        kind: "empty",
        itemCount,
      }];
    }

    return designs.map(({ item, design, assets: designAssets, kind }) => ({
      key: `${checkout.appCartId}-${item.id || design.cartItemId || design.projectName || kind}`,
      checkout,
      item,
      design,
      designAssets,
      kind,
      itemCount,
    }));
  });
}

function AdminOrdersTable({ checkouts, busyAction, onDownloadPdf, onDownloadAssets, onUpdateStatus }) {
  const rows = getAdminOrderRows(checkouts);

  return (
    <div className="admin-job-grid">
      <table className="admin-job-table admin-orders-table">
        <thead>
          <tr>
            <th style={{ minWidth: 220 }}>Order</th>
            <th style={{ width: 130 }}>Job</th>
            <th style={{ minWidth: 220 }}>Order item</th>
            <th style={{ minWidth: 260 }}>Details</th>
            <th style={{ width: 100 }}>Assets</th>
            <th style={{ width: 210 }}>Status</th>
            <th className="admin-job-actions-col" style={{ width: 420 }}>Actions</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ key, checkout, item, design, designAssets, kind, itemCount }) => {
            const isTeamDesign = kind === "team-design";
            const hasDesign = Boolean(design);
            const productionStatus = getOrderProductionStatus(checkout);
            const statusActionId = `status-${checkout.appCartId}`;
            const actionKey = `${checkout.appCartId}-${item?.id || design?.cartItemId || design?.projectName || "empty"}`;

            return (
              <tr key={key} className={isTeamDesign ? "is-team-design" : kind === "empty" ? "is-empty-order" : ""}>
                <td>
                  <div className="admin-job-title">{checkout.appOrderId || checkout.appCartId}</div>
                  <div className="admin-job-meta">{formatDate(checkout.createdAt)}</div>
                  <div className="responsive-row" style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", marginTop: 8 }}>
                    <span className="tag">{checkout.status || "checkout_created"}</span>
                    <span className="admin-job-meta" style={{ marginTop: 0 }}>{itemCount} item{itemCount === 1 ? "" : "s"}</span>
                  </div>
                </td>
                <td>
                  <span className={`tag admin-job-type-tag ${isTeamDesign ? "accent" : ""}`}>
                    {isTeamDesign ? "Team design" : hasDesign ? "Customer design" : "No album job"}
                  </span>
                </td>
                <td>
                  <div className="admin-job-title">{item?.name || design?.projectName || "No album design job"}</div>
                  <div className="admin-job-meta">{item?.tier || "Album"}{item?.variantTitle ? ` · ${item.variantTitle}` : ""}</div>
                </td>
                <td>
                  <div className="admin-job-title">{design?.projectName || (hasDesign ? "Untitled project" : "Awaiting design details")}</div>
                  <div className="admin-job-meta">
                    {isTeamDesign ? "Internal team to design" : hasDesign ? `${design.spreadCount || 0} spreads · ${design.pageCount || 0} pages` : "No production files yet"}
                  </div>
                </td>
                <td>
                  <span className="admin-job-count">{designAssets.length}</span>
                </td>
                <td>
                  <select
                    className="select admin-job-status-select"
                    value={productionStatus}
                    onChange={(event) => onUpdateStatus(checkout, event.target.value)}
                    disabled={busyAction === statusActionId}
                  >
                    {ORDER_STATUSES.map((status) => (
                      <option key={status} value={status}>{status}</option>
                    ))}
                  </select>
                  {busyAction === statusActionId && (
                    <div className="admin-job-meta" style={{ marginTop: 6 }}>Saving status...</div>
                  )}
                </td>
                <td className="admin-job-actions-col">
                  <div className="admin-job-actions">
                    {checkout.checkoutUrl && (
                      <a className="btn btn-ghost btn-sm" href={checkout.checkoutUrl} target="_blank" rel="noreferrer">Shopify</a>
                    )}
                    {hasDesign && !isTeamDesign && (
                      <button className="btn btn-primary btn-sm" onClick={() => onDownloadPdf(checkout, design)} disabled={busyAction === `pdf-${actionKey}`}>
                        {busyAction === `pdf-${actionKey}` ? "Creating PDF..." : "Download PDF"}
                      </button>
                    )}
                    <button className="btn btn-ghost btn-sm" onClick={() => onDownloadAssets(checkout, design)} disabled={!designAssets.length || !hasDesign || busyAction === `assets-${actionKey}`}>
                      {busyAction === `assets-${actionKey}` ? "Creating ZIP..." : "Download ZIP"}
                    </button>
                    {hasDesign && !isTeamDesign && (
                      <button className="btn btn-ghost btn-sm" onClick={() => downloadJson(design, `${cleanFileName(design.projectName || checkout.appOrderId, "album-design")}.json`)}>
                        Design JSON
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default AdminPage;
