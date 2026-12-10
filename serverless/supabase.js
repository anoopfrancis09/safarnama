import { config, requireSupabaseConfig } from "./config.js";

function isoNow() {
  return new Date().toISOString();
}

function restUrl(table, query = "") {
  requireSupabaseConfig();
  const base = config.supabase.url.replace(/\/$/, "");
  return `${base}/rest/v1/${table}${query}`;
}

async function supabaseRequest(table, { method = "GET", query = "", body, headers = {} } = {}) {
  requireSupabaseConfig();

  const response = await fetch(restUrl(table, query), {
    method,
    headers: {
      apikey: config.supabase.serviceRoleKey,
      Authorization: `Bearer ${config.supabase.serviceRoleKey}`,
      "Content-Type": "application/json",
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const text = await response.text();
  const payload = text ? JSON.parse(text) : null;

  if (!response.ok) {
    const message = payload?.message || payload?.hint || payload?.details || `Supabase ${table} request failed with ${response.status}`;
    throw new Error(message);
  }

  return payload;
}

function isMissingColumnError(error, columnName) {
  return String(error?.message || "")
    .toLowerCase()
    .includes(`'${String(columnName).toLowerCase()}' column`);
}

function omitKey(record, key) {
  const next = { ...record };
  delete next[key];
  return next;
}

function encodeFilter(value) {
  return encodeURIComponent(String(value));
}

function toCheckoutRow(record) {
  return {
    user_id: record.userId,
    app_cart_id: record.appCartId,
    app_order_id: record.appOrderId,
    shopify_cart_id: record.shopifyCartId || null,
    checkout_url: record.checkoutUrl || null,
    status: record.status || "checkout_created",
    items: record.items || [],
    metadata: record.metadata || {},
    created_at: record.createdAt || isoNow(),
    updated_at: record.updatedAt || null,
  };
}

function fromCheckoutRow(row) {
  if (!row) return null;
  return {
    userId: row.user_id,
    appCartId: row.app_cart_id,
    appOrderId: row.app_order_id,
    shopifyCartId: row.shopify_cart_id,
    checkoutUrl: row.checkout_url,
    status: row.status,
    items: row.items || [],
    metadata: row.metadata || {},
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toOrderRow(record) {
  const totalPrice = record.totalPrice === undefined || record.totalPrice === null || record.totalPrice === "" ? null : Number(record.totalPrice);
  const subtotalPrice = record.subtotalPrice === undefined || record.subtotalPrice === null || record.subtotalPrice === "" ? null : Number(record.subtotalPrice);

  return {
    user_id: record.userId || null,
    shopify_order_id: record.shopifyOrderId,
    shopify_numeric_order_id: record.shopifyNumericOrderId ? String(record.shopifyNumericOrderId) : null,
    app_cart_id: record.appCartId || null,
    app_order_id: record.appOrderId || null,
    order_name: record.orderName || null,
    order_number: record.orderNumber ? String(record.orderNumber) : null,
    email: record.email || null,
    financial_status: record.financialStatus || null,
    status: record.orderStatus || record.status || record.financialStatus || record.topic || null,
    currency: record.currency || null,
    total_price: Number.isNaN(totalPrice) ? null : totalPrice,
    subtotal_price: Number.isNaN(subtotalPrice) ? null : subtotalPrice,
    payload: record.raw || record,
    created_at: record.createdAt || isoNow(),
    processed_at: record.processedAt || null,
  };
}

function fromOrderRow(row) {
  if (!row) return null;
  const payload = row.payload || {};
  return {
    ...payload,
    userId: row.user_id,
    shopifyOrderId: row.shopify_order_id,
    shopifyNumericOrderId: row.shopify_numeric_order_id,
    appCartId: row.app_cart_id,
    appOrderId: row.app_order_id,
    orderName: row.order_name,
    orderNumber: row.order_number,
    email: row.email,
    financialStatus: row.financial_status,
    status: row.status,
    orderStatus: row.status,
    currency: row.currency,
    totalPrice: row.total_price,
    subtotalPrice: row.subtotal_price,
    createdAt: row.created_at,
    processedAt: row.processed_at,
  };
}

function toAlbumDesignRow(item, appCartId) {
  const design = item.albumDesign;
  return {
    cart_item_id: item.id,
    app_cart_id: appCartId,
    product_slug: item.slug || null,
    project_name: design.projectName || item.project || "New album",
    status: item.status || (design.isComplete ? "complete" : "draft"),
    is_complete: Boolean(design.isComplete),
    spread_count: Number(design.spreadCount || 0),
    page_count: Number(design.pageCount || 0),
    design,
    photo_library: design.photoLibrary || [],
    updated_at: isoNow(),
  };
}

function collectAlbumAssets(design, albumDesignId = null) {
  const byPath = new Map();
  const addPhoto = (photo = {}) => {
    const storagePath = photo.storagePath || photo.path;
    if (!storagePath || byPath.has(storagePath)) return;

    byPath.set(storagePath, {
      album_design_id: albumDesignId,
      bucket: photo.storageBucket || photo.bucket || "album-photos",
      storage_path: storagePath,
      file_name: photo.fileName || photo.name || null,
      mime_type: photo.contentType || photo.mimeType || null,
      size_bytes: photo.size || photo.sizeBytes || null,
      width: photo.width || null,
      height: photo.height || null,
    });
  };

  (design?.photoLibrary || []).forEach(addPhoto);
  addPhoto(design?.designPdf);
  (design?.spreads || []).forEach((spread) => {
    (spread.items || []).forEach(addPhoto);
  });

  return [...byPath.values()];
}

export const store = {
  async claimDesignDraft(draftId, userId) {
    await supabaseRequest("design_drafts", {
      method: "POST",
      query: "?on_conflict=draft_id",
      body: { draft_id: draftId, user_id: userId },
      headers: { Prefer: "resolution=ignore-duplicates" },
    });
    const rows = await supabaseRequest("design_drafts", {
      query: `?draft_id=eq.${encodeFilter(draftId)}&select=user_id&limit=1`,
    });
    return rows?.[0]?.user_id === userId;
  },

  async saveCheckout(record) {
    const rows = await supabaseRequest("checkouts", {
      method: "POST",
      query: "?select=*",
      body: toCheckoutRow(record),
      headers: { Prefer: "resolution=merge-duplicates,return=representation" },
    });
    return fromCheckoutRow(rows?.[0]);
  },

  async saveAlbumDesignsForCheckout(items, appCartId) {
    const designItems = items.filter((item) => item.albumDesign);
    const rows = designItems
      .map((item) => toAlbumDesignRow(item, appCartId));

    if (!rows.length) return [];

    const savedDesigns = await supabaseRequest("album_designs", {
      method: "POST",
      query: "?on_conflict=cart_item_id&select=*",
      body: rows,
      headers: { Prefer: "resolution=merge-duplicates,return=representation" },
    });

    const assetRows = savedDesigns.flatMap((savedDesign, index) => collectAlbumAssets(designItems[index]?.albumDesign, savedDesign.id));
    if (assetRows.length) {
      await this.saveAlbumAssets(assetRows);
    }

    return savedDesigns;
  },

  async saveAlbumAssets(assets) {
    const rows = (Array.isArray(assets) ? assets : [assets])
      .filter((asset) => asset?.storage_path || asset?.storagePath)
      .map((asset) => ({
        album_design_id: asset.album_design_id || asset.albumDesignId || null,
        bucket: asset.bucket || asset.storageBucket || "album-photos",
        storage_path: asset.storage_path || asset.storagePath,
        file_name: asset.file_name || asset.fileName || asset.name || null,
        mime_type: asset.mime_type || asset.mimeType || asset.contentType || null,
        size_bytes: asset.size_bytes || asset.sizeBytes || asset.size || null,
        width: asset.width || null,
        height: asset.height || null,
      }));

    if (!rows.length) return [];

    return supabaseRequest("album_assets", {
      method: "POST",
      query: "?on_conflict=storage_path&select=*",
      body: rows,
      headers: { Prefer: "resolution=merge-duplicates,return=representation" },
    });
  },

  async listAlbumAssets() {
    return supabaseRequest("album_assets", {
      query: "?select=*&order=created_at.desc",
    });
  },

  async updateCheckout(appCartId, patch) {
    const existing = await supabaseRequest("checkouts", {
      query: `?app_cart_id=eq.${encodeFilter(appCartId)}&select=*`,
    });
    const current = existing?.[0] || {};
    const metadata = {
      ...(current.metadata || {}),
      ...(patch.metadata || {}),
      ...(patch.shopifyOrderId ? { shopifyOrderId: patch.shopifyOrderId } : {}),
      ...(patch.orderName ? { orderName: patch.orderName } : {}),
      ...(patch.orderStatus ? { orderStatus: patch.orderStatus, orderStatusUpdatedAt: isoNow() } : {}),
    };

    const rows = await supabaseRequest("checkouts", {
      method: "PATCH",
      query: `?app_cart_id=eq.${encodeFilter(appCartId)}&select=*`,
      body: {
        status: patch.status || current.status || "checkout_created",
        app_order_id: patch.appOrderId || current.app_order_id,
        metadata,
        updated_at: isoNow(),
      },
      headers: { Prefer: "return=representation" },
    });

    return fromCheckoutRow(rows?.[0]);
  },

  async hasWebhookEvent(webhookId) {
    const rows = await supabaseRequest("webhook_events", {
      query: `?webhook_id=eq.${encodeFilter(webhookId)}&select=webhook_id&limit=1`,
    });
    return Boolean(rows?.length);
  },

  async saveWebhookEvent(record) {
    const rows = await supabaseRequest("webhook_events", {
      method: "POST",
      query: "?select=*",
      body: {
        webhook_id: record.webhookId,
        topic: record.topic || null,
        app_cart_id: record.appCartId || null,
        app_order_id: record.appOrderId || null,
        received_at: record.receivedAt || isoNow(),
        payload: record.payload || {},
      },
      headers: { Prefer: "resolution=merge-duplicates,return=representation" },
    });
    return rows?.[0];
  },

  async saveOrder(record) {
    let orderStatus = record.orderStatus || record.status || "";
    let userId = record.userId || null;
    if (record.appCartId || record.appOrderId) {
      const filter = record.appCartId
        ? `app_cart_id=eq.${encodeFilter(record.appCartId)}`
        : `app_order_id=eq.${encodeFilter(record.appOrderId)}`;
      const checkouts = await supabaseRequest("checkouts", {
        query: `?${filter}&select=user_id,metadata&limit=1`,
      });
      userId = checkouts?.[0]?.user_id || userId;
      if (!orderStatus) orderStatus = checkouts?.[0]?.metadata?.orderStatus || "";
    }

    // Orders created outside this storefront have no verified app account owner.
    if (!userId) return null;
    const orderRow = toOrderRow({ ...record, userId, orderStatus });
    let rows;
    try {
      rows = await supabaseRequest("orders", {
        method: "POST",
        query: "?select=*",
        body: orderRow,
        headers: { Prefer: "resolution=merge-duplicates,return=representation" },
      });
    } catch (error) {
      if (!isMissingColumnError(error, "status")) throw error;
      rows = await supabaseRequest("orders", {
        method: "POST",
        query: "?select=*",
        body: omitKey(orderRow, "status"),
        headers: { Prefer: "resolution=merge-duplicates,return=representation" },
      });
    }
    return fromOrderRow(rows?.[0]);
  },

  async updateOrderStatus({ appCartId, appOrderId, status }) {
    const updatedAt = isoNow();
    const checkoutFilter = appCartId
      ? `app_cart_id=eq.${encodeFilter(appCartId)}`
      : `app_order_id=eq.${encodeFilter(appOrderId)}`;
    const orderFilter = appCartId
      ? `app_cart_id=eq.${encodeFilter(appCartId)}`
      : `app_order_id=eq.${encodeFilter(appOrderId)}`;

    const existingCheckouts = await supabaseRequest("checkouts", {
      query: `?${checkoutFilter}&select=*&limit=1`,
    });
    const currentCheckout = existingCheckouts?.[0] || null;
    let checkout = null;

    if (currentCheckout) {
      const checkoutRows = await supabaseRequest("checkouts", {
        method: "PATCH",
        query: `?${checkoutFilter}&select=*`,
        body: {
          metadata: {
            ...(currentCheckout.metadata || {}),
            orderStatus: status,
            orderStatusUpdatedAt: updatedAt,
          },
          updated_at: updatedAt,
        },
        headers: { Prefer: "return=representation" },
      });
      checkout = fromCheckoutRow(checkoutRows?.[0]);
    }

    let orderRows = [];
    let orderStatusColumnMissing = false;
    try {
      orderRows = await supabaseRequest("orders", {
        method: "PATCH",
        query: `?${orderFilter}&select=*`,
        body: { status },
        headers: { Prefer: "return=representation" },
      });
    } catch (error) {
      if (!isMissingColumnError(error, "status")) throw error;
      orderStatusColumnMissing = true;
    }

    return {
      checkout,
      order: fromOrderRow(orderRows?.[0]),
      orderStatusColumnMissing,
    };
  },

  async listOrders({ appCartId, userId } = {}) {
    const filter = [appCartId && `app_cart_id=eq.${encodeFilter(appCartId)}`, userId && `user_id=eq.${encodeFilter(userId)}`].filter(Boolean).join("&");
    const rows = await supabaseRequest("orders", {
      query: `?${filter ? `${filter}&` : ""}select=*&order=created_at.desc`,
    });
    return (rows || []).map(fromOrderRow);
  },

  async listCheckouts({ userId } = {}) {
    const rows = await supabaseRequest("checkouts", {
      query: `?${userId ? `user_id=eq.${encodeFilter(userId)}&` : ""}select=*&order=created_at.desc`,
    });
    return (rows || []).map(fromCheckoutRow);
  },

  async findOrderStatus(appOrderId, userId = null) {
    const encoded = encodeFilter(appOrderId);
    const ownerFilter = userId ? `&user_id=eq.${encodeFilter(userId)}` : "";
    const [orders, checkouts] = await Promise.all([
      supabaseRequest("orders", {
        query: `?app_order_id=eq.${encoded}${ownerFilter}&select=*&limit=1`,
      }),
      supabaseRequest("checkouts", {
        query: `?app_order_id=eq.${encoded}${ownerFilter}&select=*&limit=1`,
      }),
    ]);

    return {
      order: fromOrderRow(orders?.[0]),
      checkout: fromCheckoutRow(checkouts?.[0]),
    };
  },
};
