const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const crypto = require("node:crypto");
const express = require("express");
const cookieParser = require("cookie-parser");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");

process.env.JWT_KEY = "integration-test-jwt-key";
process.env.RAZORPAY_TEST_KEY = "rzp_test_unit_key";
process.env.RAZORPAY_TEST_SECRET = "rzp_test_unit_secret";

const { Admin } = require("../Models/admin");
const { Product } = require("../Models/ProductModel");
const { Cart } = require("../Models/cart");
const { Payment } = require("../Models/payment");
const { Order } = require("../Models/order");
const { errorHandler } = require("../middlewares/errorHandler");

const adminRouter = require("../routes/admin");
const productRouter = require("../routes/product");
const paymentRouter = require("../routes/payment");
const cartRouter = require("../routes/cart");
const orderRouter = require("../routes/order");
const categoryRouter = require("../routes/category");

function buildTestApp({ authUser = null } = {}) {
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use(cookieParser());
  app.use((req, _res, next) => {
    req.isAuthenticated = () => Boolean(authUser);
    if (authUser) {
      req.user = authUser;
      req.session = { passport: { user: authUser._id } };
    } else {
      req.session = {};
    }
    next();
  });

  app.use("/admin", adminRouter);
  app.use("/products", productRouter);
  app.use("/payment", paymentRouter);
  app.use("/cart", cartRouter);
  app.use("/order", orderRouter);
  app.use("/category", categoryRouter);
  app.use(errorHandler);
  return app;
}

async function withServer(app, fn) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("protected admin/payment routes reject unauthenticated requests with 401", async () => {
  await withServer(buildTestApp(), async (baseUrl) => {
    const r1 = await fetch(`${baseUrl}/products`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ name: "Hack", price: 1, category: "Food" }),
    });
    assert.equal(r1.status, 401);

    const r2 = await fetch(`${baseUrl}/category`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ name: "Snacks" }),
    });
    assert.equal(r2.status, 401);

    const r3 = await fetch(`${baseUrl}/payment/create/order`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ amount: 1 }),
    });
    assert.equal(r3.status, 401);

    const r4 = await fetch(`${baseUrl}/payment/api/payment/verify`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(r4.status, 401);

    const r5 = await fetch(`${baseUrl}/admin/dashboard`, {
      headers: { accept: "application/json" },
    });
    assert.equal(r5.status, 401);
  });
});

test("POST /admin/login enforces bcrypt verification (rejects wrong password, accepts right password)", async () => {
  const realHash = await bcrypt.hash("StrongPass!123", 10);
  const origFindOne = Admin.findOne;
  Admin.findOne = async ({ email }) =>
    email === "admin@mintcart.com"
      ? { email: "admin@mintcart.com", role: "admin", password: realHash }
      : null;

  try {
    await withServer(buildTestApp(), async (baseUrl) => {
      const bad = await fetch(`${baseUrl}/admin/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "admin@mintcart.com", password: "wrong" }),
        redirect: "manual",
      });
      assert.equal(bad.status, 401);

      const good = await fetch(`${baseUrl}/admin/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "admin@mintcart.com",
          password: "StrongPass!123",
        }),
        redirect: "manual",
      });
      assert.equal(good.status, 302);
      assert.equal(good.headers.get("location"), "/admin/dashboard");
      const setCookie = good.headers.get("set-cookie") || "";
      assert.match(setCookie, /token=/);
      assert.match(setCookie, /HttpOnly/i);
    });
  } finally {
    Admin.findOne = origFindOne;
  }
});

test("POST /admin/orders/status/:id validates ObjectId and status enum", async () => {
  const adminToken = jwt.sign(
    { email: "admin@mintcart.com", admin: true, role: "admin" },
    process.env.JWT_KEY,
  );
  const validId = new mongoose.Types.ObjectId().toString();

  await withServer(buildTestApp(), async (baseUrl) => {
    const badId = await fetch(`${baseUrl}/admin/orders/status/not-an-id`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: `token=${adminToken}`,
      },
      body: JSON.stringify({ status: "shipped" }),
    });
    assert.equal(badId.status, 400);

    const badStatus = await fetch(`${baseUrl}/admin/orders/status/${validId}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: `token=${adminToken}`,
      },
      body: JSON.stringify({ status: "free_order" }),
    });
    assert.equal(badStatus.status, 400);
  });
});

test("POST /payment/api/payment/verify rejects invalid signature, blocks duplicate payment, and persists server-calculated total", async () => {
  const userId = new mongoose.Types.ObjectId();
  const productId = new mongoose.Types.ObjectId();
  const orderId = "order_VerifyTest001";
  const paymentId = "pay_VerifyTest001";
  const validSig = crypto
    .createHmac("sha256", process.env.RAZORPAY_TEST_SECRET)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");

  const origCartFindOne = Cart.findOne;
  const origCartDelete = Cart.findOneAndDelete;
  const origProdFind = Product.find;
  const origProdUpdate = Product.findOneAndUpdate;
  const origPayFindOne = Payment.findOne;
  const origPayCreate = Payment.create;
  const origOrderCreate = Order.create;

  let stock = 5;
  let existingPaymentRecord = null;
  let createdOrder = null;
  let createdPayment = null;

  Cart.findOne = () => ({
    lean: async () => ({
      user: userId,
      products: [{ product: productId, quantity: 2, price: 1 }], // stale/tampered
    }),
  });
  Cart.findOneAndDelete = async () => ({ deleted: true });
  Product.find = () => ({
    select: () => ({
      lean: async () => [{ _id: productId, name: "Fresh Milk (1 L)", price: 68, stock }],
    }),
  });
  Product.findOneAndUpdate = async (filter, update) => {
    const reqQty = filter.stock.$gte;
    if (stock < reqQty) return null;
    stock += update.$inc.stock;
    return { _id: productId, stock };
  };
  Payment.findOne = () => ({
    lean: async () => existingPaymentRecord,
  });
  Payment.create = async (doc) => {
    createdPayment = { _id: new mongoose.Types.ObjectId(), ...doc };
    existingPaymentRecord = createdPayment;
    return createdPayment;
  };
  Order.create = async (doc) => {
    createdOrder = doc;
    return doc;
  };

  try {
    await withServer(buildTestApp({ authUser: { _id: userId } }), async (baseUrl) => {
      // 1) Invalid signature rejected
      const badSig = await fetch(`${baseUrl}/payment/api/payment/verify`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          razorpay_order_id: orderId,
          razorpay_payment_id: paymentId,
          razorpay_signature: "0".repeat(64),
          amount: 1,
          address: "42 MG Road",
        }),
      });
      assert.equal(badSig.status, 400);

      // 2) Valid signature succeeds with server-calculated total (2*68 + 34 = 170, NOT client's 1!)
      const ok = await fetch(`${baseUrl}/payment/api/payment/verify`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          razorpay_order_id: orderId,
          razorpay_payment_id: paymentId,
          razorpay_signature: validSig,
          amount: 1, // tampered!
          cart: [{ product: productId.toString(), quantity: 99 }], // tampered!
          address: "42 MG Road",
        }),
      });
      assert.equal(ok.status, 200);
      const okBody = await ok.json();
      assert.equal(okBody.success, true);
      assert.equal(okBody.total, 170);
      assert.equal(createdPayment.amount, 170);
      assert.equal(createdOrder.totalPrice, 170);
      assert.equal(createdOrder.products[0].quantity, 2);
      assert.equal(stock, 3); // decremented atomically from 5 -> 3

      // 3) Duplicate replay rejected with 409
      const dup = await fetch(`${baseUrl}/payment/api/payment/verify`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          razorpay_order_id: orderId,
          razorpay_payment_id: paymentId,
          razorpay_signature: validSig,
          amount: 170,
          address: "42 MG Road",
        }),
      });
      assert.equal(dup.status, 409);
      assert.equal(stock, 3); // stock unchanged on duplicate replay
    });
  } finally {
    Cart.findOne = origCartFindOne;
    Cart.findOneAndDelete = origCartDelete;
    Product.find = origProdFind;
    Product.findOneAndUpdate = origProdUpdate;
    Payment.findOne = origPayFindOne;
    Payment.create = origPayCreate;
    Order.create = origOrderCreate;
  }
});

test("GET /order/details/:id forbids access to another user's order (403)", async () => {
  const ownerId = new mongoose.Types.ObjectId();
  const otherUserId = new mongoose.Types.ObjectId();
  const origOrderFindOne = Order.findOne;
  Order.findOne = () => ({
    populate: async () => ({
      orderID: "order_Private1",
      user: ownerId,
      products: [],
      status: "confirmed",
      totalPrice: 170,
    }),
  });

  const app = buildTestApp({ authUser: { _id: otherUserId } });
  app.set("view engine", "ejs");
  app.set("views", require("path").join(__dirname, "..", "views"));

  try {
    await withServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/order/details/order_Private1`);
      assert.equal(res.status, 403);
    });
  } finally {
    Order.findOne = origOrderFindOne;
  }
});

test("GET /cart/add/:id rejects invalid ObjectId and out-of-stock products", async () => {
  const userId = new mongoose.Types.ObjectId();
  const outId = new mongoose.Types.ObjectId();
  const origCartFindOne = Cart.findOne;
  const origProdFindById = Product.findById;

  Cart.findOne = async () => null;
  Product.findById = () => ({
    select: async () => ({ _id: outId, name: "Empty Item", price: 50, stock: 0 }),
  });

  const app = buildTestApp({ authUser: { _id: userId } });
  app.set("view engine", "ejs");
  app.set("views", require("path").join(__dirname, "..", "views"));

  try {
    await withServer(app, async (baseUrl) => {
      const bad = await fetch(`${baseUrl}/cart/add/not-a-valid-id`);
      assert.equal(bad.status, 400);

      const oos = await fetch(`${baseUrl}/cart/add/${outId}`);
      assert.equal(oos.status, 409);
    });
  } finally {
    Cart.findOne = origCartFindOne;
    Product.findById = origProdFindById;
  }
});
