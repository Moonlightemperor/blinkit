const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");
const { Product } = require("./Models/ProductModel");
const { Category } = require("./Models/category");
require("dotenv").config();

const IMAGES_DIR = path.join(__dirname, "public", "images", "products");

const productsToSeed = [
  {
    name: "Fresh Milk (1 L)",
    price: 68,
    category: "Dairy",
    stock: 50,
    description: "Farm fresh toned milk.",
    imageFile: "fresh-milk.jpg"
  },
  {
    name: "Classic Paneer (200 g)",
    price: 85,
    category: "Dairy",
    stock: 30,
    description: "Rich, soft and fresh paneer.",
    imageFile: "classic-paneer.jpg"
  },
  {
    name: "Potato Chips - Spicy (52 g)",
    price: 20,
    category: "Snacks",
    stock: 100,
    description: "Deliciously spiced potato chips.",
    imageFile: "spicy-potato-chips.jpg"
  },
  {
    name: "Aloo Bhujia (200 g)",
    price: 110,
    category: "Snacks",
    stock: 45,
    description: "Crunchy potato and gram flour savory snack.",
    imageFile: "aloo-bhujia.jpg"
  },
  {
    name: "Cola Soft Drink (750 ml)",
    price: 40,
    category: "Beverages",
    stock: 80,
    description: "Refreshing cola drink.",
    imageFile: "cola-soft-drink.jpg"
  },
  {
    name: "Energy Drink (250 ml)",
    price: 125,
    category: "Beverages",
    stock: 25,
    description: "Vitalizes body and mind.",
    imageFile: "energy-drink.jpg"
  },
  {
    name: "Cream Beauty Bathing Bar",
    price: 150,
    category: "Personal Care",
    stock: 60,
    description: "Contains 1/4 moisturizing cream.",
    imageFile: "cream-beauty-bathing-bar.jpg"
  },
  {
    name: "Strong Teeth Toothpaste",
    price: 115,
    category: "Personal Care",
    stock: 75,
    description: "Strong teeth, fresh breath.",
    imageFile: "strong-teeth-toothpaste.jpg"
  },
  {
    name: "Premium Wheat Atta (5 kg)",
    price: 280,
    category: "Grocery & Staples",
    stock: 20,
    description: "Premium quality wheat flour.",
    imageFile: "premium-wheat-atta.jpg"
  },
  {
    name: "Iodised Salt (1 kg)",
    price: 28,
    category: "Grocery & Staples",
    stock: 150,
    description: "Vacuum evaporated salt.",
    imageFile: "iodised-salt.jpg"
  }
];

async function seed() {
  try {
    await mongoose.connect(process.env.MONGOURL);
    console.log("Connected to DB...");

    for (const item of productsToSeed) {
      console.log(`Processing ${item.name}...`);
      
      // Ensure category exists
      let isCategory = await Category.findOne({ name: item.category });
      if (!isCategory) {
        await Category.create({ name: item.category });
        console.log(`Created category ${item.category}`);
      }

      // Load local product image
      const imagePath = path.join(IMAGES_DIR, item.imageFile);
      const buffer = fs.readFileSync(imagePath);

      // Update existing product image or create product
      const existing = await Product.findOne({ name: item.name });
      if (existing) {
        await Product.updateMany({ name: item.name }, { $set: { image: buffer } });
        console.log(`Updated image for ${item.name}!`);
      } else {
        await Product.create({
          name: item.name,
          price: item.price,
          category: item.category,
          stock: item.stock,
          description: item.description,
          image: buffer
        });
        console.log(`Successfully added ${item.name}!`);
      }
    }

    console.log("Seeding complete!");
    process.exit(0);
  } catch (error) {
    console.error("Error seeding:", error);
    process.exit(1);
  }
}

seed();
