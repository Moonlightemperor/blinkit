const express = require("express");
const router = express.Router();
const mongoose = require("mongoose");
const Joi = require("joi");
const { User } = require("../Models/user");
const { Order } = require("../Models/order");
const { Cart } = require("../Models/cart");
const { userIsLoggedIn } = require("../middlewares/admin");
const { writeLimiter } = require("../middlewares/rateLimiter");

const addressInputSchema = Joi.object({
  address: Joi.string().trim().min(4).max(200).required(),
  city: Joi.string().trim().min(2).max(80).required(),
  state: Joi.string().trim().min(2).max(80).required(),
  zip: Joi.string()
    .trim()
    .pattern(/^[0-9A-Za-z\-\s]{4,12}$/)
    .required(),
  phone: Joi.string()
    .trim()
    .pattern(/^[0-9+\-\s]{10,15}$/)
    .required(),
});

router.get("/login", function (req, res) {
  res.render("user_login");
});

router.get("/logout", function (req, res, next) {
  req.logOut(function (err) {
    if (err) {
      return next(err);
    }
    req.session.destroy((destroyErr) => {
      if (destroyErr) return next(destroyErr);
      res.clearCookie("connect.sid");
      res.redirect("/users/login");
    });
  });
});

router.post("/address/add", userIsLoggedIn, writeLimiter, async function (req, res, next) {
  try {
    const { error, value } = addressInputSchema.validate(req.body, {
      abortEarly: true,
      stripUnknown: true,
    });
    if (error) {
      return res.status(400).render("order-error", {
        title: "Invalid address",
        message: error.details[0].message,
        user: req.user,
      });
    }

    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).redirect("/users/login");
    }

    user.addresses.push(value);
    await user.save();

    return res.redirect(req.get("Referrer") || "/cart");
  } catch (err) {
    return next(err);
  }
});

router.post("/address/delete/:id", userIsLoggedIn, writeLimiter, async function (req, res, next) {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).render("order-error", {
        title: "Invalid address",
        message: "The specified address ID is invalid.",
        user: req.user,
      });
    }

    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).redirect("/users/login");
    }

    user.addresses = user.addresses.filter(
      (addr) => addr._id.toString() !== req.params.id,
    );
    await user.save();
    return res.redirect(req.get("Referrer") || "/users/profile");
  } catch (err) {
    return next(err);
  }
});

router.post("/address/edit/:id", userIsLoggedIn, writeLimiter, async function (req, res, next) {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).render("order-error", {
        title: "Invalid address",
        message: "The specified address ID is invalid.",
        user: req.user,
      });
    }

    const { error, value } = addressInputSchema.validate(req.body, {
      abortEarly: true,
      stripUnknown: true,
    });
    if (error) {
      return res.status(400).render("order-error", {
        title: "Invalid address",
        message: error.details[0].message,
        user: req.user,
      });
    }

    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).redirect("/users/login");
    }

    const addrIndex = user.addresses.findIndex(
      (addr) => addr._id.toString() === req.params.id,
    );
    if (addrIndex !== -1) {
      user.addresses[addrIndex] = {
        ...user.addresses[addrIndex].toObject(),
        ...value,
      };
      await user.save();
    }

    return res.redirect(req.get("Referrer") || "/users/profile");
  } catch (err) {
    return next(err);
  }
});

router.get("/profile", userIsLoggedIn, async function (req, res, next) {
  try {
    const [user, orders, cart] = await Promise.all([
      User.findById(req.user._id).lean(),
      Order.find({ user: req.user._id })
        .sort({ createdAt: -1 })
        .populate("products.product", "name price category")
        .lean(),
      Cart.findOne({ user: req.user._id }).lean(),
    ]);

    const cartCount = cart && cart.products ? cart.products.length : 0;

    return res.render("profile", {
      user,
      orders,
      cartCount,
    });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
