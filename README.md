# MintCart — Fresh essentials. Delivered in minutes.

A full-stack quick-commerce grocery platform built with **Node.js**, **Express.js**, **EJS**, **Tailwind CSS**, and **MongoDB**.

MintCart lets customers browse curated everyday essentials, search by product or category, manage carts and addresses, track live delivery routes, and complete payments securely with **Razorpay** — paired with a complete admin dashboard for managing inventory and orders.

---

## Live Demo

- Live Website: https://blinkit-opal.vercel.app/

---

## Features

### Authentication & Authorization
- Google OAuth 2.0 customer sign-in (Passport.js + MongoDB session store)
- JWT-based admin authentication and protected routes
- Role separation between storefront customers and store admins

### Storefront & Shopping Experience
- Express quick-commerce storefront with MintCart design system (`Plus Jakarta Sans` + emerald/mint palette)
- Custom studio product photography across all 13 catalog items
- Search by name and filter by category
- Cart management with quantity updates, saved delivery addresses, and instant checkout bar
- Order history, receipts, and Leaflet live delivery route view

### Payments
- Razorpay payment gateway integration
- Server-side payment signature verification

### Admin Dashboard
- Live counts for products, categories, and orders
- Create, search, and delete products & categories
- Track and update customer order statuses

---

## Tech Stack

- **Frontend:** EJS, JavaScript (ES6+), Tailwind CSS, Swiper, RemixIcon, Leaflet
- **Backend:** Node.js, Express.js, MongoDB (Mongoose), Passport.js, JWT
- **Payments & Hosting:** Razorpay, Vercel, Git & GitHub

---

## Project Structure

```text
├── config/         # MongoDB connection, Multer, Passport Google OAuth
├── middlewares/    # Auth & admin JWT guards
├── Models/         # Mongoose schemas (Product, Category, User, Cart, Order, Payment, Admin)
├── public/images/  # MintCart SVG logo/icon & studio product catalog images
├── routes/         # Express route modules
├── views/          # EJS templates & MintCart shared header/footer partials
├── app.js          # Application entrypoint
└── seed.js         # Catalog seed & image updater
```

---

## Author

Pradyumna Kumar
- Portfolio: https://portfolio-ai-seven-ashen.vercel.app/
- Live Project: https://blinkit-opal.vercel.app/
