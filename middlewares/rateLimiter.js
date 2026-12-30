/**
 * Lightweight, zero-dependency sliding-window rate limiter middleware.
 * Suitable for auth, payment, and sensitive write endpoints.
 */
function createRateLimiter({
  windowMs = 15 * 60 * 1000,
  max = 20,
  message = "Too many requests. Please try again later.",
  keyGenerator,
} = {}) {
  const hits = new Map();

  // Periodic cleanup to avoid unbounded memory growth on long-running processes
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, timestamps] of hits.entries()) {
      const fresh = timestamps.filter((t) => now - t < windowMs);
      if (fresh.length === 0) {
        hits.delete(key);
      } else {
        hits.set(key, fresh);
      }
    }
  }, Math.min(windowMs, 5 * 60 * 1000));

  if (typeof cleanup.unref === "function") {
    cleanup.unref();
  }

  return function rateLimitMiddleware(req, res, next) {
    const now = Date.now();
    const key =
      typeof keyGenerator === "function"
        ? keyGenerator(req)
        : req.ip || req.headers["x-forwarded-for"] || "unknown";

    const existing = hits.get(key) || [];
    const recent = existing.filter((t) => now - t < windowMs);

    if (recent.length >= max) {
      const retryAfterSec = Math.max(
        1,
        Math.ceil((windowMs - (now - recent[0])) / 1000),
      );
      res.set("Retry-After", String(retryAfterSec));
      res.set("X-RateLimit-Limit", String(max));
      res.set("X-RateLimit-Remaining", "0");
      return res.status(429).json({
        success: false,
        message,
        retryAfterSeconds: retryAfterSec,
      });
    }

    recent.push(now);
    hits.set(key, recent);
    res.set("X-RateLimit-Limit", String(max));
    res.set("X-RateLimit-Remaining", String(Math.max(0, max - recent.length)));
    return next();
  };
}

const authLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 15,
  message: "Too many authentication attempts. Please wait 15 minutes.",
});

const adminLoginLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: "Too many admin login attempts. Please wait 15 minutes.",
});

const paymentLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 15,
  message: "Too many payment requests. Please wait a few minutes.",
});

const writeLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 40,
  message: "Too many requests. Please slow down and try again.",
});

module.exports = {
  createRateLimiter,
  authLimiter,
  adminLoginLimiter,
  paymentLimiter,
  writeLimiter,
};
