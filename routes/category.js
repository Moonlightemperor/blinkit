const express = require("express");
const router = express.Router();

const { Category, validateCategory } = require("../Models/category");
const { validateAdmin } = require("../middlewares/admin");

router.post("/", validateAdmin, async function (req, res, next) {
  try {
    const { error, value } = validateCategory({ name: req.body?.name });
    if (error) {
      return res.status(400).json({
        success: false,
        message: error.details[0].message,
      });
    }

    await Category.create({ name: value.name });
    return res.redirect(req.get("Referrer") || "/admin/dashboard");
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "Category already exists",
      });
    }
    return next(err);
  }
});

module.exports = router;
