const express = require("express");
const path = require("path");
const cookieParser = require("cookie-parser");
const expressSession = require("express-session");
const passport = require("passport");
const mongoStorePkg = require("connect-mongo");
const MongoStore = mongoStorePkg.MongoStore || mongoStorePkg.default || mongoStorePkg;

require("dotenv").config();

const indexRouter = require("./routes/index");
const authRouter = require("./routes/auth");
const adminRouter = require("./routes/admin");
const productRouter = require("./routes/product");
const categoryRouter = require("./routes/category");
const userRouter = require("./routes/user");
const cartRouter = require("./routes/cart");
const paymentRouter = require("./routes/payment");
const orderRouter = require("./routes/order");
const connectDb = require("./config/db");
const { notFoundHandler, errorHandler } = require("./middlewares/errorHandler");
require("./config/passport");

const app = express();
const isProd = process.env.NODE_ENV === "production";

if (!process.env.SESSION_SECRET) {
  console.warn(
    "WARNING: SESSION_SECRET is not set. Set a strong secret in environment variables.",
  );
}
if (!process.env.JWT_KEY) {
  console.warn(
    "WARNING: JWT_KEY is not set. Admin authentication will reject tokens until configured.",
  );
}

app.set("trust proxy", 1);
app.set("view engine", "ejs");
app.disable("x-powered-by");

app.use(express.static(path.join(__dirname, "public")));
app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true, limit: "2mb" }));

app.use(
  expressSession({
    resave: false,
    saveUninitialized: false,
    secret: process.env.SESSION_SECRET || require("crypto").randomBytes(32).toString("hex"),
    store: process.env.MONGOURL
      ? MongoStore.create({
          mongoUrl: process.env.MONGOURL,
          ttl: 14 * 24 * 60 * 60, // 14 days
        })
      : undefined,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: isProd,
      maxAge: 14 * 24 * 60 * 60 * 1000,
    },
  }),
);
app.use(passport.initialize());
app.use(passport.session());
app.use(cookieParser());

app.use("/", indexRouter);
app.use("/auth", authRouter);
app.use("/admin", adminRouter);
app.use("/products", productRouter);
app.use("/category", categoryRouter);
app.use("/users", userRouter);
app.use("/cart", cartRouter);
app.use("/payment", paymentRouter);
app.use("/order", orderRouter);

// Centralized 404 and error handling
app.use(notFoundHandler);
app.use(errorHandler);

const PORT = process.env.PORT || 3000;

async function startServer() {
  try {
    await connectDb();
    app.listen(PORT, () => {
      console.log(`Server is running on port ${PORT}`);
    });
  } catch (error) {
    console.error("Failed to start server:", error.message);
    process.exit(1);
  }
}

if (require.main === module || process.env.VERCEL) {
  startServer();
}

module.exports = app;
