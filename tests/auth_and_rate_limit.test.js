const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");

process.env.JWT_KEY = "unit-test-jwt-secret";

const { validateAdmin, userIsLoggedIn } = require("../middlewares/admin");
const { createRateLimiter } = require("../middlewares/rateLimiter");
const { errorHandler, notFoundHandler } = require("../middlewares/errorHandler");

function createMockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    redirectedTo: null,
    rendered: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    set(key, val) {
      this.headers[key] = val;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    redirect(target) {
      this.redirectedTo = target;
      return this;
    },
    render(view, data) {
      this.rendered = { view, data };
      return this;
    },
  };
  return res;
}

test("validateAdmin rejects missing token with 401", () => {
  const req = { cookies: {}, headers: { accept: "application/json" } };
  const res = createMockRes();
  let nextCalled = false;
  validateAdmin(req, res, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 401);
});

test("validateAdmin rejects valid JWT without admin role with 403", () => {
  const userToken = jwt.sign({ email: "user@example.com", role: "user" }, process.env.JWT_KEY);
  const req = { cookies: { token: userToken }, headers: { accept: "application/json" } };
  const res = createMockRes();
  let nextCalled = false;
  validateAdmin(req, res, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 403);
});

test("validateAdmin allows valid admin JWT and superadmin role", () => {
  for (const payload of [
    { email: "admin@mintcart.com", admin: true, role: "admin" },
    { email: "owner@mintcart.com", role: "superadmin" },
  ]) {
    const token = jwt.sign(payload, process.env.JWT_KEY);
    const req = { cookies: { token }, headers: {} };
    const res = createMockRes();
    let nextCalled = false;
    validateAdmin(req, res, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, true);
    assert.equal(req.user.email, payload.email);
  }
});

test("userIsLoggedIn returns 401 JSON for API requests and redirects HTML requests", () => {
  const apiReq = {
    isAuthenticated: () => false,
    headers: { accept: "application/json" },
  };
  const apiRes = createMockRes();
  userIsLoggedIn(apiReq, apiRes, () => {});
  assert.equal(apiRes.statusCode, 401);

  const webReq = {
    isAuthenticated: () => false,
    headers: { accept: "text/html" },
  };
  const webRes = createMockRes();
  userIsLoggedIn(webReq, webRes, () => {});
  assert.equal(webRes.redirectedTo, "/users/login");

  const authedReq = {
    isAuthenticated: () => true,
    headers: {},
  };
  let passed = false;
  userIsLoggedIn(authedReq, createMockRes(), () => {
    passed = true;
  });
  assert.equal(passed, true);
});

test("createRateLimiter allows requests up to limit and returns 429 with Retry-After", () => {
  const limiter = createRateLimiter({ windowMs: 60_000, max: 3 });
  const req = { ip: "203.0.113.10", headers: {} };

  for (let i = 0; i < 3; i++) {
    const res = createMockRes();
    let nextCalled = false;
    limiter(req, res, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, true);
  }

  const blockedRes = createMockRes();
  let blockedNext = false;
  limiter(req, blockedRes, () => {
    blockedNext = true;
  });
  assert.equal(blockedNext, false);
  assert.equal(blockedRes.statusCode, 429);
  assert.ok(Number(blockedRes.headers["Retry-After"]) >= 1);
  assert.equal(blockedRes.headers["X-RateLimit-Remaining"], "0");
});

test("errorHandler hides internal stack/details on 500 and maps 11000 to 409", () => {
  const req = {
    method: "POST",
    originalUrl: "/payment/api/payment/verify",
    path: "/api/payment/verify",
    headers: { accept: "application/json" },
  };

  const res500 = createMockRes();
  errorHandler(new Error("SENSITIVE DB STRING"), req, res500, () => {});
  assert.equal(res500.statusCode, 500);
  assert.equal(res500.body.message.includes("SENSITIVE"), false);

  const dupErr = new Error("dup key");
  dupErr.code = 11000;
  const res409 = createMockRes();
  errorHandler(dupErr, req, res409, () => {});
  assert.equal(res409.statusCode, 409);

  const res404 = createMockRes();
  notFoundHandler(req, res404, () => {});
  assert.equal(res404.statusCode, 404);
});
