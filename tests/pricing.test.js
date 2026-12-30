const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

const {
  CHECKOUT_FEE,
  computeServerTotals,
  escapeRegex,
  verifyRazorpaySignature,
  isValidOrderStatus,
} = require("../utils/pricing");

test("computeServerTotals calculates authoritative subtotal, fee, and total ignoring client prices", () => {
  const productsById = new Map([
    ["p1", { _id: "p1", name: "Fresh Milk (1 L)", price: 68, stock: 10 }],
    ["p2", { _id: "p2", name: "Classic Paneer (200 g)", price: 85, stock: 5 }],
  ]);

  const result = computeServerTotals(
    [
      { product: "p1", quantity: 2, price: 1 }, // tampered client price ignored
      { product: "p2", quantity: 1, price: 0 }, // tampered client price ignored
    ],
    productsById,
  );

  assert.equal(result.ok, true);
  assert.equal(result.subtotal, 68 * 2 + 85);
  assert.equal(result.fee, CHECKOUT_FEE);
  assert.equal(result.total, 68 * 2 + 85 + CHECKOUT_FEE);
  assert.equal(result.items[0].price, 68);
  assert.equal(result.items[1].price, 85);
});

test("computeServerTotals rejects empty cart", () => {
  const result = computeServerTotals([], new Map());
  assert.equal(result.ok, false);
  assert.equal(result.status, 400);
});

test("computeServerTotals rejects insufficient stock with 409", () => {
  const productsById = new Map([
    ["p1", { _id: "p1", name: "Fresh Milk (1 L)", price: 68, stock: 2 }],
  ]);

  const result = computeServerTotals(
    [{ product: "p1", quantity: 3 }],
    productsById,
    { strictStock: true },
  );

  assert.equal(result.ok, false);
  assert.equal(result.status, 409);
  assert.match(result.error, /Only 2 unit/);
});

test("computeServerTotals rejects out-of-stock and deleted products", () => {
  const outOfStock = computeServerTotals(
    [{ product: "p1", quantity: 1 }],
    new Map([["p1", { _id: "p1", name: "Paneer", price: 85, stock: 0 }]]),
  );
  assert.equal(outOfStock.ok, false);
  assert.equal(outOfStock.status, 409);

  const missing = computeServerTotals(
    [{ product: "missing", quantity: 1 }],
    new Map(),
  );
  assert.equal(missing.ok, false);
  assert.equal(missing.status, 400);
});

test("computeServerTotals rejects invalid quantities", () => {
  const productsById = new Map([
    ["p1", { _id: "p1", name: "Milk", price: 68, stock: 10 }],
  ]);
  for (const qty of [0, -1, 1.5, NaN]) {
    const res = computeServerTotals([{ product: "p1", quantity: qty }], productsById);
    assert.equal(res.ok, false);
    assert.equal(res.status, 400);
  }
});

test("verifyRazorpaySignature validates authentic signatures and rejects tampering", () => {
  const secret = "test_secret_123456";
  const orderId = "order_Test12345";
  const paymentId = "pay_Test67890";
  const validSig = crypto
    .createHmac("sha256", secret)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");

  assert.equal(
    verifyRazorpaySignature({ orderId, paymentId, signature: validSig, secret }),
    true,
  );
  assert.equal(
    verifyRazorpaySignature({
      orderId,
      paymentId,
      signature: validSig.slice(0, -1) + (validSig.endsWith("0") ? "1" : "0"),
      secret,
    }),
    false,
  );
  assert.equal(
    verifyRazorpaySignature({ orderId, paymentId, signature: "short", secret }),
    false,
  );
  assert.equal(
    verifyRazorpaySignature({ orderId, paymentId, signature: "", secret }),
    false,
  );
});

test("escapeRegex neutralizes regex metacharacters", () => {
  const escaped = escapeRegex("chips (52g) [spicy].*+?");
  const rx = new RegExp(escaped, "i");
  assert.equal(rx.test("chips (52g) [spicy].*+?"), true);
  assert.equal(rx.test("chips 52g spicyXXX"), false);
});

test("isValidOrderStatus allows only schema enum values", () => {
  for (const st of ["pending", "confirmed", "shipped", "delivered", "cancelled"]) {
    assert.equal(isValidOrderStatus(st), true);
  }
  assert.equal(isValidOrderStatus("refunded"), false);
  assert.equal(isValidOrderStatus("hacked"), false);
});
