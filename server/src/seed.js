import 'dotenv/config';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { User, Product } from './models.js';

if (!process.env.MONGODB_URI) throw new Error('Set MONGODB_URI in server/.env before seeding.');
await mongoose.connect(process.env.MONGODB_URI);
const email = 'seller@freshlink.local';
let seller = await User.findOne({ email });
if (!seller) seller = await User.create({ name: 'Green Basket Farm', email, role: 'seller', passwordHash: await bcrypt.hash('FreshLinkDemo123', 12) });
const examples = [
  { name: 'Alphonso Mango', category: 'fruits', description: 'Sweet seasonal mangoes from a local grower.', price: 120, unit: 'per kg', stockQuantity: 18 },
  { name: 'Garden Tomatoes', category: 'vegetables', description: 'Freshly picked, ripe tomatoes.', price: 38, unit: 'per kg', stockQuantity: 25 },
  { name: 'Baby Spinach', category: 'vegetables', description: 'Tender leafy greens, harvested this week.', price: 25, unit: 'per bunch', stockQuantity: 14 },
  { name: 'Guava', category: 'fruits', description: 'Crisp local guavas.', price: 55, unit: 'per kg', stockQuantity: 12 }
];
for (const item of examples) await Product.updateOne({ sellerId: seller._id, name: item.name }, { $setOnInsert: { ...item, sellerId: seller._id, isActive: true } }, { upsert: true });
console.log(`Seeded ${examples.length} demo products. Demo seller: ${email} / FreshLinkDemo123`);
await mongoose.disconnect();
