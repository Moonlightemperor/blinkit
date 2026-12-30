const express = require("express");
const router = express.Router();
const Joi = require("joi");

require("dotenv").config();

const { Payment } = require("../Models/payment");
const { Order } = require("../Models/order");
const { Cart } = require("../Models/cart");
const { Product } = require("../Models/ProductModel");
const { userIsLoggedIn } = require("../middlewares/admin");
const { paymentLimiter } = require("../middlewares/rateLimiter");
const {
  computeServerTotals,
  verifyRazorpaySignature,
} = require("../utils/pricing");

const Razorpay = require("razorpay");

let razorpayClient = null;
function getRazorpayClient() {
  if (
    !process.env.RAZORPAY_TEST_KEY ||
    !process.env.RAZORPAY_TEST_SECRET
  ) {
    const err = new Error("Razorpay credentials are not configured on the server.");
    err.status = 500;
    throw err;
  }
  if (!razorpayClient) {
    razorpayClient = new Razorpay({
      key_id: process.env.RAZORPAY_TEST_KEY,
      key_secret: process.env.RAZORPAY_TEST_SECRET,
    });
  }
  return razorpayClient;
}

const verifyPaymentSchema = Joi.object({
  razorpay_order_id: Joi.string().trim().min(4).max(100).required(),
  razorpay_payment_id: Joi.string().trim().min(4).max(100).required(),
  razorpay_signature: Joi.string().trim().min(16).max(256).required(),
  address: Joi.string().trim().min(3).max(200).optional(),
}).unknown(true); // ignore legacy client-sent amount/cart; server always recomputes!

async function loadAuthoritativeCartTotals(userId) {
  const cart = await Cart.findOne({ user: userId }).lean();
  if (!cart || !Array.isArray(cart.products) || cart.products.length === 0) {
    return { ok: false, status: 400, error: "Cart is empty" };
  }

  const productIds = cart.products.map((item) => item.product).filter(Boolean);
  const dbProducts = await Product.find({ _id: { $in: productIds } })
    .select("name price stock")
    .lean();
  const productsById = new Map(dbProducts.map((p) => [p._id.toString(), p]));

  return computeServerTotals(cart.products, productsById, { strictStock: true });
}

router.post("/create/order", userIsLoggedIn, paymentLimiter, async (req, res) => {
  try {
    // Always calculate the order amount server-side from MongoDB Cart + Product prices.
    const totals = await loadAuthoritativeCartTotals(req.user._id);
    if (!totals.ok) {
      return res.status(totals.status || 400).json({
        success: false,
        message: totals.error,
      });
    }

    const amountInPaise = Math.round(totals.total * 100);
    if (amountInPaise <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid calculated order total",
      });
    }

    const razorpay = getRazorpayClient();
    const order = await razorpay.orders.create({
      amount: amountInPaise,
      currency: "INR",
      receipt: `rcpt_${Date.now()}_${req.user._id.toString().slice(-6)}`,
    });

    return res.json({
      success: true,
      order,
      breakdown: {
        subtotal: totals.subtotal,
        fee: totals.fee,
        total: totals.total,
      },
    });
  } catch (err) {
    console.error("CREATE ORDER ERROR:", err.message);
    return res.status(err.status || 500).json({
      success: false,
      message: "Could not initialize payment order. Please try again.",
    });
  }
});

router.post("/api/payment/verify", userIsLoggedIn, paymentLimiter, async (req, res) => {
  const decremented = [];
  try {
    const { error, value } = verifyPaymentSchema.validate(req.body, {
      abortEarly: true,
    });
    if (error) {
      return res.status(400).json({
        success: false,
        message: error.details[0].message,
      });
    }

    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      address,
    } = value;

    const secret = process.env.RAZORPAY_TEST_SECRET;
    if (!secret) {
      return res.status(500).json({
        success: false,
        message: "Payment gateway is not configured.",
      });
    }

    const isValidSig = verifyRazorpaySignature({
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      signature: razorpay_signature,
      secret,
    });

    if (!isValidSig) {
      return res.status(400).json({
        success: false,
        message: "Invalid payment signature",
      });
    }

    // Duplicate payment protection (pre-check + unique index guard)
    const existingPayment = await Payment.findOne({
      $or: [
        { paymentId: razorpay_payment_id },
        { orderId: razorpay_order_id },
        { transactionID: razorpay_payment_id },
      ],
    }).lean();

    if (existingPayment) {
      return res.status(409).json({
        success: false,
        message: "This payment has already been processed.",
        razorpay_order_id: existingPayment.orderId,
        razorpay_payment_id: existingPayment.paymentId,
      });
    }

    // Recompute authoritative cart totals & verify stock server-side
    const totals = await loadAuthoritativeCartTotals(req.user._id);
    if (!totals.ok) {
      return res.status(totals.status || 400).json({
        success: false,
        message: totals.error,
      });
    }

    // Atomically decrement stock for each item; roll back on any insufficient stock race
    for (const item of totals.items) {
      const updated = await Product.findOneAndUpdate(
        { _id: item.product, stock: { $gte: item.quantity } },
        { $inc: { stock: -item.quantity } },
        { new: true },
      );
      if (!updated) {
        for (const prev of decremented) {
          await Product.findByIdAndUpdate(prev.product, {
            $inc: { stock: prev.quantity },
          });
        }
        return res.status(409).json({
          success: false,
          message: `Insufficient stock for "${item.name || "one of your items"}".`,
        });
      }
      decremented.push({ product: item.product, quantity: item.quantity });
    }

    // Create Payment record (unique indexes prevent race-condition duplicates)
    const newPayment = await Payment.create({
      transactionID: razorpay_payment_id,
      user: req.user._id,
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      signature: razorpay_signature,
      amount: totals.total,
      currency: "INR",
      status: "success",
    });

    // Create Order record using server-authoritative items and total
    await Order.create({
      orderID: razorpay_order_id,
      user: req.user._id,
      products: totals.items.map((item) => ({
        product: item.product,
        quantity: item.quantity,
      })),
      totalPrice: totals.total,
      address: address || "No Address Provided",
      status: "confirmed",
      payment: newPayment._id,
    });

    await Cart.findOneAndDelete({ user: req.user._id });

    return res.json({
      success: true,
      message: "Payment verified successfully",
      razorpay_order_id,
      razorpay_payment_id,
      total: totals.total,
    });
  } catch (err) {
    // Roll back any stock decrements if persistence failed
    for (const prev of decremented) {
      await Product.findByIdAndUpdate(prev.product, {
        $inc: { stock: prev.quantity },
      }).catch(() => {});
    }

    if (err.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "Duplicate payment detected. This order is already recorded.",
      });
    }

    console.error("Payment verification error:", {
      error: err.message,
      orderId: req.body?.razorpay_order_id,
      userId: req.user?._id,
    });

    return res.status(500).json({
      success: false,
      message: "Payment verification failed. Please try again or contact support.",
    });
  }
});

module.exports = router;
