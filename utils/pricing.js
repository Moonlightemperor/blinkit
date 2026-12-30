const crypto = require("crypto");

const CHECKOUT_FEE = 34;

/**
 * Escape user input before building a RegExp to prevent ReDoS / invalid pattern errors.
 */
function escapeRegex(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Recompute authoritative cart line items and totals from database Product documents.
 * Validates stock availability for every item when `strictStock` is true.
 *
 * @param {Array<{product: any, quantity: number}>} cartItems
 * @param {Map<string, { _id: any, name?: string, price: number, stock?: number }>} productsById
 * @param {{ strictStock?: boolean, fee?: number }} [options]
 */
function computeServerTotals(cartItems, productsById, options = {}) {
  const { strictStock = true, fee = CHECKOUT_FEE } = options;

  if (!Array.isArray(cartItems) || cartItems.length === 0) {
    return {
      ok: false,
      error: "Cart is empty",
      status: 400,
      items: [],
      subtotal: 0,
      fee: 0,
      total: 0,
    };
  }

  const normalizedItems = [];
  let subtotal = 0;

  for (const rawItem of cartItems) {
    const productId = rawItem?.product?._id
      ? rawItem.product._id.toString()
      : rawItem?.product?.toString();
    const quantity = Number(rawItem?.quantity);

    if (!productId || !Number.isInteger(quantity) || quantity < 1) {
      return {
        ok: false,
        error: "Invalid cart item or quantity",
        status: 400,
        items: [],
        subtotal: 0,
        fee: 0,
        total: 0,
      };
    }

    const dbProduct = productsById.get(productId);
    if (!dbProduct) {
      return {
        ok: false,
        error: "One or more products in your cart are no longer available",
        status: 400,
        items: [],
        subtotal: 0,
        fee: 0,
        total: 0,
      };
    }

    const unitPrice = Number(dbProduct.price);
    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      return {
        ok: false,
        error: `Invalid price for product "${dbProduct.name || productId}"`,
        status: 400,
        items: [],
        subtotal: 0,
        fee: 0,
        total: 0,
      };
    }

    const availableStock = Number(dbProduct.stock ?? 0);
    if (strictStock && availableStock < quantity) {
      return {
        ok: false,
        error:
          availableStock <= 0
            ? `"${dbProduct.name || "Item"}" is out of stock`
            : `Only ${availableStock} unit(s) of "${dbProduct.name || "item"}" left in stock`,
        status: 409,
        items: [],
        subtotal: 0,
        fee: 0,
        total: 0,
      };
    }

    const lineTotal = Math.round(unitPrice * quantity * 100) / 100;
    subtotal += lineTotal;
    normalizedItems.push({
      product: dbProduct._id,
      name: dbProduct.name,
      quantity,
      price: unitPrice,
      lineTotal,
    });
  }

  subtotal = Math.round(subtotal * 100) / 100;
  const total = Math.round((subtotal + fee) * 100) / 100;

  return {
    ok: true,
    items: normalizedItems,
    subtotal,
    fee,
    total,
  };
}

/**
 * Constant-time Razorpay HMAC-SHA256 signature verification.
 */
function verifyRazorpaySignature({ orderId, paymentId, signature, secret }) {
  if (!orderId || !paymentId || !signature || !secret) {
    return false;
  }

  const expectedHex = crypto
    .createHmac("sha256", String(secret))
    .update(`${orderId}|${paymentId}`)
    .digest("hex");

  const expectedBuf = Buffer.from(expectedHex, "utf8");
  const receivedBuf = Buffer.from(String(signature), "utf8");

  if (expectedBuf.length !== receivedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

const ALLOWED_ORDER_STATUSES = [
  "pending",
  "confirmed",
  "shipped",
  "delivered",
  "cancelled",
];

function isValidOrderStatus(status) {
  return ALLOWED_ORDER_STATUSES.includes(status);
}

module.exports = {
  CHECKOUT_FEE,
  ALLOWED_ORDER_STATUSES,
  escapeRegex,
  computeServerTotals,
  verifyRazorpaySignature,
  isValidOrderStatus,
};
