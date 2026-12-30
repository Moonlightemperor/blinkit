const express = require("express");
const router = express.Router();
const mongoose = require("mongoose");
const { Product, validateProduct } = require("../Models/ProductModel");
const { Category } = require("../Models/category");
const upload = require("../config/multer_config");
const { validateAdmin, userIsLoggedIn } = require("../middlewares/admin");
const { Cart } = require("../Models/cart");
const { escapeRegex } = require("../utils/pricing");

function detectImageMimeType(buffer) {
  if (!buffer || buffer.length < 4) return "image/jpeg";
  if (buffer[0] === 0xff && buffer[1] === 0xd8) return "image/jpeg";
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return "image/png";
  }
  if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46) {
    return "image/gif";
  }
  if (
    buffer.length >= 12 &&
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  ) {
    return "image/webp";
  }
  return "image/jpeg";
}

const STATIC_PRODUCT_IMAGES = {
  "paalak ke patte": "paalak-ke-patte.jpg",
  "wheat flour": "wheat-flour.jpg",
  "ashirvad aata": "ashirvad-aata.jpg",
  "fresh milk (1 l)": "fresh-milk.jpg",
  "classic paneer (200 g)": "classic-paneer.jpg",
  "potato chips - spicy (52 g)": "spicy-potato-chips.jpg",
  "aloo bhujia (200 g)": "aloo-bhujia.jpg",
  "cola soft drink (750 ml)": "cola-soft-drink.jpg",
  "energy drink (250 ml)": "energy-drink.jpg",
  "cream beauty bathing bar": "cream-beauty-bathing-bar.jpg",
  "strong teeth toothpaste": "strong-teeth-toothpaste.jpg",
  "premium wheat atta (5 kg)": "premium-wheat-atta.jpg",
  "iodised salt (1 kg)": "iodised-salt.jpg",
};

router.get("/image/:id", async function (req, res) {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).send("Invalid product ID");
    }

    const product = await Product.findById(req.params.id).select("name image").lean();
    if (!product) {
      return res.status(404).send("Image not found");
    }

    const staticFile =
      product.name && STATIC_PRODUCT_IMAGES[product.name.trim().toLowerCase()];
    if (staticFile) {
      res.set("Cache-Control", "public, max-age=86400");
      return res.redirect(302, `/images/products/${staticFile}`);
    }

    if (!product.image) {
      return res.status(404).send("Image not found");
    }

    let imgBuffer = product.image;
    if (imgBuffer && imgBuffer._bsontype === "Binary") {
      imgBuffer = imgBuffer.buffer;
    } else if (imgBuffer && imgBuffer.buffer && Buffer.isBuffer(imgBuffer.buffer)) {
      imgBuffer = imgBuffer.buffer;
    }

    res.set("Cache-Control", "public, max-age=86400");
    res.type(detectImageMimeType(imgBuffer));
    return res.send(imgBuffer);
  } catch (error) {
    return res.status(500).send("Could not fetch image");
  }
});

router.get("/search", userIsLoggedIn, async function (req, res, next) {
  try {
    const query = String(req.query.q || "").trim().slice(0, 100);
    const cart = await Cart.findOne({ user: req.session.passport.user }).lean();

    const filter = query
      ? { name: { $regex: escapeRegex(query), $options: "i" } }
      : {};
    const products = await Product.find(filter)
      .select("name price category")
      .lean();

    return res.render("search", {
      products,
      query,
      somethingInCart: Boolean(cart && cart.products && cart.products.length > 0),
      cartCount: cart?.products?.length || 0,
    });
  } catch (error) {
    return next(error);
  }
});

router.get("/category/:category", userIsLoggedIn, async function (req, res, next) {
  try {
    const category = String(req.params.category || "").trim().slice(0, 60);
    const cart = await Cart.findOne({ user: req.session.passport.user }).lean();

    const products = await Product.find({
      category: { $regex: new RegExp(`^${escapeRegex(category)}$`, "i") },
    })
      .select("name price category")
      .lean();

    return res.render("search", {
      products,
      query: category,
      somethingInCart: Boolean(cart && cart.products && cart.products.length > 0),
      cartCount: cart?.products?.length || 0,
    });
  } catch (error) {
    return next(error);
  }
});

router.get("/", userIsLoggedIn, async function (req, res, next) {
  try {
    const [products, cart, rnproducts] = await Promise.all([
      Product.aggregate([
        { $project: { name: 1, price: 1, category: 1 } },
        { $sort: { _id: -1 } },
        { $group: { _id: "$category", products: { $push: "$$ROOT" } } },
        {
          $project: {
            category: "$_id",
            products: { $slice: ["$products", 6] },
            _id: 0,
          },
        },
      ]),
      Cart.findOne({ user: req.session.passport.user }).lean(),
      Product.aggregate([
        { $project: { name: 1, price: 1 } },
        { $sample: { size: 2 } },
      ]),
    ]);

    const finalResult = {};
    products.forEach((item) => {
      finalResult[item.category] = item.products;
    });

    return res.render("index", {
      products: finalResult,
      rnproducts,
      somethingInCart: Boolean(cart && cart.products && cart.products.length > 0),
      cartCount: cart?.products?.length || 0,
    });
  } catch (error) {
    return next(error);
  }
});

router.get("/delete/:id", validateAdmin, async function (req, res, next) {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid product ID",
      });
    }

    await Product.findOneAndDelete({ _id: req.params.id });
    return res.redirect("/admin/products");
  } catch (error) {
    return next(error);
  }
});

router.post("/delete", validateAdmin, async function (req, res, next) {
  try {
    const productId = req.body?.product_id;
    if (!mongoose.Types.ObjectId.isValid(productId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid product ID",
      });
    }

    await Product.findOneAndDelete({ _id: productId });
    return res.redirect(req.get("Referrer") || "/admin/products");
  } catch (error) {
    return next(error);
  }
});

router.post(
  "/",
  validateAdmin,
  upload.single("image"),
  async function (req, res, next) {
    try {
      const { name, price, category, stock, description } = req.body;
      const { error, value } = validateProduct({
        name,
        price,
        category,
        stock,
        description,
      });

      if (error) {
        return res.status(400).json({
          success: false,
          message: error.details[0].message,
        });
      }

      if (!req.file || !req.file.buffer) {
        return res.status(400).json({
          success: false,
          message: "Product image file is required",
        });
      }

      const existingCategory = await Category.findOne({
        name: value.category.toLowerCase(),
      });
      if (!existingCategory) {
        await Category.create({ name: value.category.toLowerCase() });
      }

      await Product.create({
        name: value.name,
        price: value.price,
        category: value.category,
        image: req.file.buffer,
        description: value.description,
        stock: value.stock ?? 0,
      });

      return res.redirect("/admin/dashboard");
    } catch (error) {
      return next(error);
    }
  },
);

module.exports = router;
