const jwt = require("jsonwebtoken");

require("dotenv").config();

const ALLOWED_ADMIN_ROLES = new Set(["admin", "superadmin"]);

function isApiRequest(req) {
  return Boolean(
    req.xhr ||
      (req.headers.accept &&
        req.headers.accept.indexOf("json") > -1 &&
        req.headers.accept.indexOf("text/html") === -1),
  );
}

function validateAdmin(req, res, next) {
  try {
    const token = req.cookies && req.cookies.token;
    if (!token) {
      if (isApiRequest(req)) {
        return res.status(401).json({
          success: false,
          message: "Authentication required",
        });
      }
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    if (!process.env.JWT_KEY) {
      return res.status(500).json({
        success: false,
        message: "Server authentication misconfigured",
      });
    }

    const data = jwt.verify(token, process.env.JWT_KEY);
    const hasAdminRole =
      data &&
      (data.admin === true || ALLOWED_ADMIN_ROLES.has(data.role));

    if (!hasAdminRole) {
      return res.status(403).json({
        success: false,
        message: "Admin privileges required",
      });
    }

    req.user = data;
    return next();
  } catch (err) {
    return res.status(401).json({
      success: false,
      message: "Invalid or expired token",
    });
  }
}

function userIsLoggedIn(req, res, next) {
  if (typeof req.isAuthenticated === "function" && req.isAuthenticated()) {
    return next();
  }

  // For API requests, return JSON
  if (isApiRequest(req)) {
    return res.status(401).json({
      success: false,
      message: "Authentication required",
    });
  }

  // For web requests, redirect to login
  return res.redirect("/users/login");
}

module.exports = { validateAdmin, userIsLoggedIn, ALLOWED_ADMIN_ROLES };
