const express = require("express");
const router = express.Router();
const mongoose = require("mongoose");
const Joi = require("joi");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const { Admin } = require("../Models/admin");
const { validateAdmin } = require("../middlewares/admin");
const { adminLoginLimiter } = require("../middlewares/rateLimiter");
const { Product } = require("../Models/ProductModel");
const { Category } = require("../Models/category");
const { Order } = require("../Models/order");
const { escapeRegex, isValidOrderStatus } = require("../utils/pricing");

require("dotenv").config();

const adminLoginSchema = Joi.object({
  email: Joi.string().trim().email({ tlds: { allow: false } }).max(100).required(),
  password: Joi.string().min(1).max(128).required(),
});

if (
  typeof process.env.NODE_ENV !== "undefined" &&
  process.env.NODE_ENV === "DEVELOPMENT"
) {
  router.get("/create", adminLoginLimiter, async function (req, res, next) {
    try {
      const existing = await Admin.findOne({ email: "admin@blink.com" });
      if (existing) {
        return res.status(409).send("Admin account already exists");
      }

      const initialPassword = process.env.ADMIN_SEED_PASSWORD;
      if (!initialPassword || initialPassword.length < 8) {
        return res
          .status(400)
          .send("Set ADMIN_SEED_PASSWORD (min 8 chars) in .env to bootstrap admin");
      }

      const salt = await bcrypt.genSalt(12);
      const hash = await bcrypt.hash(initialPassword, salt);

      await Admin.create({
        name: "Pradyumna",
        email: "admin@blink.com",
        password: hash,
        role: "admin",
      });

      const token = jwt.sign(
        { email: "admin@blink.com", role: "admin", admin: true },
        process.env.JWT_KEY,
        { expiresIn: "1d" },
      );
      res.cookie("token", token, {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        maxAge: 24 * 60 * 60 * 1000,
      });
      return res.send("admin created successfully");
    } catch (err) {
      return next(err);
    }
  });
}

router.get("/login", function (req, res) {
  res.render("admin_login");
});

router.post("/login", adminLoginLimiter, async function (req, res, next) {
  try {
    const { error, value } = adminLoginSchema.validate(req.body, {
      abortEarly: true,
    });
    if (error) {
      return res.status(400).send(error.details[0].message);
    }

    const email = value.email.toLowerCase();
    const admin = await Admin.findOne({ email });
    if (!admin) {
      return res.status(401).send("Invalid email or password");
    }

    const valid = await bcrypt.compare(value.password, admin.password);
    if (!valid) {
      return res.status(401).send("Invalid email or password");
    }

    const token = jwt.sign(
      { email: admin.email, role: admin.role || "admin", admin: true },
      process.env.JWT_KEY,
      { expiresIn: "1d" },
    );
    res.cookie("token", token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: 24 * 60 * 60 * 1000,
    });
    return res.redirect("/admin/dashboard");
  } catch (err) {
    return next(err);
  }
});

router.get("/dashboard", validateAdmin, async function (req, res, next) {
  try {
    const [prodcount, categcount, ordercount] = await Promise.all([
      Product.countDocuments(),
      Category.countDocuments(),
      Order.countDocuments(),
    ]);
    return res.render("admin_dashboard", { prodcount, categcount, ordercount });
  } catch (err) {
    return next(err);
  }
});

router.get("/products", validateAdmin, async function (req, res, next) {
  try {
    const products = await Product.aggregate([
      { $sort: { _id: -1 } },
      {
        $group: {
          _id: "$category",
          products: { $push: "$$ROOT" },
        },
      },
      {
        $project: {
          category: "$_id",
          products: { $slice: ["$products", 10] },
          _id: 0,
        },
      },
    ]);

    const finalResult = {};
    products.forEach((item) => {
      finalResult[item.category] = item.products;
    });

    return res.render("admin_products", { products: finalResult });
  } catch (err) {
    return next(err);
  }
});

router.get("/products/search", validateAdmin, async function (req, res, next) {
  try {
    const query = String(req.query.product_id || "").trim().slice(0, 100);
    let matchedProducts = [];

    if (query !== "") {
      const conditions = [{ name: { $regex: escapeRegex(query), $options: "i" } }];
      if (mongoose.Types.ObjectId.isValid(query)) {
        conditions.push({ _id: new mongoose.Types.ObjectId(query) });
      }
      matchedProducts = await Product.find({ $or: conditions })
        .select("-image")
        .lean();
    }

    const finalResult = {};
    matchedProducts.forEach((p) => {
      const cat = p.category || "Uncategorised";
      if (!finalResult[cat]) finalResult[cat] = [];
      finalResult[cat].push(p);
    });

    return res.render("admin_products", {
      products: finalResult,
      searchQuery: query,
    });
  } catch (err) {
    return next(err);
  }
});

router.get("/logout", function (req, res) {
  res.clearCookie("token", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
  res.redirect("/admin/login");
});

router.get("/orders", validateAdmin, async function (req, res, next) {
  try {
    const orders = await Order.find()
      .populate("user", "name email")
      .populate("products.product", "name price category")
      .sort({ createdAt: -1 });

    return res.render("admin_orders", { orders });
  } catch (err) {
    return next(err);
  }
});

router.post("/orders/status/:id", validateAdmin, async function (req, res, next) {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid order ID",
      });
    }

    const status = String(req.body?.status || "").trim().toLowerCase();
    if (!isValidOrderStatus(status)) {
      return res.status(400).json({
        success: false,
        message: "Invalid order status",
      });
    }

    const updated = await Order.findByIdAndUpdate(
      req.params.id,
      { status },
      { new: true },
    );
    if (!updated) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    return res.redirect("/admin/orders");
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
