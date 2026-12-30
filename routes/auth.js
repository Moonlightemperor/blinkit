const express = require("express");
const passport = require("passport");
const { authLimiter } = require("../middlewares/rateLimiter");

const router = express.Router();

router.get(
  "/google",
  authLimiter,
  passport.authenticate("google", {
    scope: ["profile", "email"],
  }),
);

router.get(
  "/google/callback",
  authLimiter,
  passport.authenticate("google", {
    successRedirect: "/products",
    failureRedirect: "/users/login",
  }),
);

router.get("/logout", function (req, res, next) {
  req.logOut(function (err) {
    if (err) {
      return next(err);
    }
    res.redirect("/users/login");
  });
});

module.exports = router;
