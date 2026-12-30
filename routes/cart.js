const express = require("express");
const router = express.Router();
const mongoose = require("mongoose");
const { Cart } = require("../Models/cart");
const { userIsLoggedIn } = require("../middlewares/admin");
const { Product } = require("../Models/ProductModel");
const { Order } = require("../Models/order");
const { computeServerTotals } = require("../utils/pricing");

async function syncCartFromDatabase(cart) {
  if (!cart || !Array.isArray(cart.products) || cart.products.length === 0) {
    return { items: [], subtotal: 0 };
  }

  const productIds = cart.products
    .map((item) =>
      item.product && item.product._id ? item.product._id : item.product,
    )
    .filter(Boolean);

  const dbProducts = await Product.find({ _id: { $in: productIds } })
    .select("name price stock")
    .lean();
  const productsById = new Map(dbProducts.map((p) => [p._id.toString(), p]));

  const updatedProducts = [];
  for (const item of cart.products) {
    const pid =
      item.product && item.product._id
        ? item.product._id.toString()
        : item.product.toString();
    const dbProduct = productsById.get(pid);
    if (!dbProduct) continue;

    const stock = Math.max(0, Number(dbProduct.stock) || 0);
    if (stock < 1) continue;

    const quantity = Math.min(Math.max(1, Number(item.quantity) || 1), stock);
    updatedProducts.push({
      product: dbProduct._id,
      quantity,
      price: Number(dbProduct.price),
    });
  }

  const subtotal =
    Math.round(
      updatedProducts.reduce(
        (sum, p) => sum + Number(p.price) * Number(p.quantity),
        0,
      ) * 100,
    ) / 100;

  cart.products = updatedProducts;
  cart.totalPrice = subtotal;
  await cart.save();

  return { items: updatedProducts, subtotal };
}

router.get("/", userIsLoggedIn, async function (req, res, next) {
  try {
    const [cart, rnproducts] = await Promise.all([
      Cart.findOne({ user: req.session.passport.user }),
      Product.aggregate([
        { $project: { name: 1, price: 1 } },
        { $sample: { size: 3 } },
      ]),
    ]);

    let finalprice = 0;
    let renderedProducts = [];

    if (cart) {
      await syncCartFromDatabase(cart);
      await cart.populate("products.product", "name price stock");
      renderedProducts = cart.products;
      const productsById = new Map(
        cart.products
          .filter((item) => item.product)
          .map((item) => [item.product._id.toString(), item.product]),
      );
      const totals = computeServerTotals(cart.products, productsById, {
        strictStock: false,
      });
      finalprice = totals.ok ? totals.subtotal : 0;
    }

    return res.render("cart", {
      cart: renderedProducts,
      finalprice,
      rnproducts,
      user: req.user,
      razorpayKeyId: process.env.RAZORPAY_TEST_KEY || "",
    });
  } catch (err) {
    return next(err);
  }
});

router.get("/add/:id", userIsLoggedIn, async function (req, res, next) {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).render("order-error", {
        title: "Invalid product",
        message: "The specified product ID is invalid.",
        user: req.user,
      });
    }

    const [cartExisting, product] = await Promise.all([
      Cart.findOne({ user: req.session.passport.user }),
      Product.findById(req.params.id).select("name price stock"),
    ]);

    if (!product) {
      return res.status(404).render("order-error", {
        title: "Product not found",
        message: "This product is no longer available.",
        user: req.user,
      });
    }

    const stock = Math.max(0, Number(product.stock) || 0);
    if (stock < 1) {
      return res.status(409).render("order-error", {
        title: "Out of stock",
        message: `"${product.name}" is currently out of stock.`,
        user: req.user,
      });
    }

    let cart = cartExisting;
    if (!cart) {
      cart = await Cart.create({
        user: req.session.passport.user,
        products: [
          {
            product: product._id,
            quantity: 1,
            price: Number(product.price),
          },
        ],
        totalPrice: Number(product.price),
      });
    } else {
      const existingProductIndex = cart.products.findIndex(
        (p) => p.product.toString() === product._id.toString(),
      );

      if (existingProductIndex > -1) {
        if (cart.products[existingProductIndex].quantity >= stock) {
          return res.status(409).render("order-error", {
            title: "Stock limit reached",
            message: `Only ${stock} unit(s) of "${product.name}" are available.`,
            user: req.user,
          });
        }
        cart.products[existingProductIndex].quantity += 1;
        cart.products[existingProductIndex].price = Number(product.price);
      } else {
        cart.products.push({
          product: product._id,
          quantity: 1,
          price: Number(product.price),
        });
      }

      await syncCartFromDatabase(cart);
    }

    return res.redirect(req.get("Referrer") || "/");
  } catch (err) {
    return next(err);
  }
});

router.get("/remove/:id", userIsLoggedIn, async function (req, res, next) {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.redirect("/");
    }

    const cart = await Cart.findOne({ user: req.session.passport.user });
    if (!cart) {
      return res.redirect(req.get("Referrer") || "/cart");
    }

    const index = cart.products.findIndex(
      (item) => item.product.toString() === req.params.id,
    );
    if (index === -1) {
      return res.redirect(req.get("Referrer") || "/cart");
    }

    if (cart.products[index].quantity > 1) {
      cart.products[index].quantity -= 1;
    } else {
      cart.products.splice(index, 1);
    }

    await syncCartFromDatabase(cart);
    return res.redirect(req.get("Referrer") || "/");
  } catch (err) {
    return next(err);
  }
});

router.post("/reorder/:orderId", userIsLoggedIn, async function (req, res, next) {
  try {
    const order = await Order.findOne({
      orderID: req.params.orderId,
      user: req.user._id,
    }).populate("products.product", "name price stock");

    if (!order) {
      return res.status(404).render("order-error", {
        title: "Order not found",
        message: "This order could not be found.",
        user: req.user,
      });
    }

    let cart = await Cart.findOne({ user: req.user._id });
    if (!cart) {
      cart = new Cart({
        user: req.user._id,
        products: [],
        totalPrice: 0,
      });
    }

    for (const item of order.products) {
      if (!item.product) continue;

      const stock = Math.max(0, Number(item.product.stock) || 0);
      if (stock < 1) continue;

      const existingIndex = cart.products.findIndex(
        (p) => p.product.toString() === item.product._id.toString(),
      );

      if (existingIndex > -1) {
        const newQuantity = cart.products[existingIndex].quantity + Number(item.quantity);
        cart.products[existingIndex].quantity = Math.min(newQuantity, stock);
        cart.products[existingIndex].price = Number(item.product.price);
      } else {
        cart.products.push({
          product: item.product._id,
          quantity: Math.min(Math.max(1, Number(item.quantity)), stock),
          price: Number(item.product.price),
        });
      }
    }

    await syncCartFromDatabase(cart);
    return res.redirect("/cart");
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
