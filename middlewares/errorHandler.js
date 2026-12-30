function prefersJson(req) {
  return Boolean(
    req.xhr ||
      (req.headers.accept &&
        req.headers.accept.includes("application/json") &&
        !req.headers.accept.includes("text/html")) ||
      req.path.startsWith("/api/") ||
      req.originalUrl.startsWith("/payment/"),
  );
}

function notFoundHandler(req, res, _next) {
  if (prefersJson(req)) {
    return res.status(404).json({
      success: false,
      message: "Resource not found",
    });
  }

  return res.status(404).render("order-error", {
    title: "Page not found",
    message: "The page you are looking for does not exist or has moved.",
    user: req.user,
  });
}

function errorHandler(err, req, res, _next) {
  const status =
    Number.isInteger(err.status) && err.status >= 400 && err.status < 600
      ? err.status
      : Number.isInteger(err.statusCode) &&
          err.statusCode >= 400 &&
          err.statusCode < 600
        ? err.statusCode
        : err.name === "CastError"
          ? 400
          : err.name === "ValidationError"
            ? 400
            : err.code === 11000
              ? 409
              : 500;

  const isProd = process.env.NODE_ENV === "production";
  console.error("Unhandled error:", {
    method: req.method,
    path: req.originalUrl,
    status,
    message: err.message,
    ...(isProd ? {} : { stack: err.stack }),
  });

  const safeMessage =
    status >= 500
      ? "Something went wrong. Please try again later."
      : err.message || "Request failed";

  if (prefersJson(req)) {
    return res.status(status).json({
      success: false,
      message: safeMessage,
    });
  }

  return res.status(status).render("order-error", {
    title: status === 404 ? "Page not found" : "Something went wrong",
    message: safeMessage,
    user: req.user,
  });
}

module.exports = { notFoundHandler, errorHandler };
