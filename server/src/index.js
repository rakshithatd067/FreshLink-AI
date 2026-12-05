import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { User, Product, Order } from './models.js';

const app = express();
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});
app.use(cors({ origin: process.env.CLIENT_ORIGIN || 'http://localhost:5173' }));
app.use(express.json({ limit: '100kb' }));

const tokenFor = (user) => jwt.sign({ sub: user.id, role: user.role }, process.env.JWT_SECRET, { expiresIn: '7d' });
const auth = async (req, res, next) => {
  try {
    const value = req.headers.authorization || '';
    if (!value.startsWith('Bearer ')) return res.status(401).json({ error: 'Sign in to continue.' });
    const claims = jwt.verify(value.slice(7), process.env.JWT_SECRET);
    req.user = await User.findById(claims.sub).select('_id name email role isSuspended sellerApprovalStatus');
    if (!req.user) return res.status(401).json({ error: 'Account no longer exists.' });
    if (req.user.isSuspended) return res.status(403).json({ error: 'This account is suspended. Contact marketplace support.' });
    next();
  } catch { res.status(401).json({ error: 'Your session is invalid or expired. Sign in again.' }); }
};
const allow = (...roles) => (req, res, next) => roles.includes(req.user.role) ? next() : res.status(403).json({ error: 'You do not have permission to do that.' });
const adminOnly = allow('admin');
const approvedSeller = (req, res, next) => {
  if (req.user.role === 'admin' || req.user.sellerApprovalStatus === 'approved') return next();
  return res.status(403).json({ error: `Seller application is ${req.user.sellerApprovalStatus || 'pending'}. Product listings require approval.` });
};
const asyncRoute = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
const cleanProduct = (body) => ({
  name: String(body.name || '').trim(), description: String(body.description || '').trim(),
  category: body.category, imageUrl: String(body.imageUrl || '').trim(), price: Number(body.price),
  unit: String(body.unit || '').trim(), stockQuantity: Number(body.stockQuantity),
  harvestDate: body.harvestDate || undefined, bestBeforeDate: body.bestBeforeDate || undefined
});
const validProduct = (p) => p.name && ['fruits', 'vegetables', 'other'].includes(p.category) &&
  p.unit && Number.isFinite(p.price) && p.price >= 0 && Number.isFinite(p.stockQuantity) && p.stockQuantity >= 0 &&
  (!p.imageUrl || /^https?:\/\//i.test(p.imageUrl));
const orderStatuses = ['Pending', 'Confirmed', 'Packed', 'Out for Delivery', 'Delivered', 'Cancelled'];
const isObjectIdHex = value => /^[a-f\d]{24}$/i.test(value);
const sellerStatusTransitions = {
  Pending: ['Confirmed', 'Cancelled'],
  Confirmed: ['Packed', 'Cancelled'],
  Packed: ['Out for Delivery'],
  'Out for Delivery': ['Delivered'],
  Delivered: [],
  Cancelled: []
};
const orderPage = (query) => ({
  page: Math.max(1, Number.parseInt(query.page, 10) || 1),
  limit: Math.min(50, Math.max(1, Number.parseInt(query.limit, 10) || 12))
});
const adminPage = (query) => ({ page: Math.max(1, Number.parseInt(query.page, 10) || 1), limit: Math.min(50, Math.max(1, Number.parseInt(query.limit, 10) || 20)) });
const adminUserFields = 'name email role isSuspended sellerApprovalStatus createdAt';
const adminStatuses = ['Pending', 'Confirmed', 'Packed', 'Out for Delivery', 'Delivered', 'Cancelled'];
const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const safeOrder = (order) => {
  const value = typeof order.toObject === 'function' ? order.toObject() : { ...order };
  delete value.idempotencyKey;
  delete value.__v;
  return value;
};
const orderReply = (orders, checkoutGroupId, replayed = false) => ({
  checkoutGroupId,
  totalAmount: Math.round(orders.reduce((sum, order) => sum + order.totalAmount, 0) * 100) / 100,
  replayed,
  orders: orders.map(safeOrder)
});

app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
app.post('/api/auth/register', asyncRoute(async (req, res) => {
  const { name, email, password, role = 'customer', preferredLanguage = 'en' } = req.body || {};
  const normalizedName = typeof name === 'string' ? name.trim() : '';
  const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!normalizedName || normalizedName.length > 100 || normalizedEmail.length > 254 || !/^\S+@\S+\.\S+$/.test(normalizedEmail) ||
      typeof password !== 'string' || password.length < 8 || Buffer.byteLength(password, 'utf8') > 1024)
    return res.status(400).json({ error: 'Enter a valid name and email, and a password between 8 and 1024 UTF-8 bytes.' });
  if (!['customer', 'seller'].includes(role)) return res.status(400).json({ error: 'Choose customer or seller account.' });
  if (!['en', 'kn', 'hi'].includes(preferredLanguage)) return res.status(400).json({ error: 'Choose a supported language.' });
  if (await User.exists({ email: normalizedEmail })) return res.status(409).json({ error: 'An account with that email already exists.' });
  const user = await User.create({ name: normalizedName, email: normalizedEmail, passwordHash: await bcrypt.hash(password, 12), role, preferredLanguage, ...(role === 'seller' ? { sellerApprovalStatus: 'pending' } : {}) });
  res.status(201).json({ token: tokenFor(user), user: { id: user.id, name: user.name, email: user.email, role: user.role, isSuspended: user.isSuspended, sellerApprovalStatus: user.sellerApprovalStatus } });
}));
app.post('/api/auth/login', asyncRoute(async (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!email || email.length > 254 || !password || Buffer.byteLength(password, 'utf8') > 1024)
    return res.status(401).json({ error: 'Email or password is incorrect.' });
  const user = await User.findOne({ email });
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) return res.status(401).json({ error: 'Email or password is incorrect.' });
  if (user.isSuspended) return res.status(403).json({ error: 'This account is suspended. Contact marketplace support.' });
  res.json({ token: tokenFor(user), user: { id: user.id, name: user.name, email: user.email, role: user.role, isSuspended: user.isSuspended, sellerApprovalStatus: user.sellerApprovalStatus } });
}));
app.get('/api/auth/me', auth, (req, res) => res.json({ user: req.user }));

app.get('/api/products', asyncRoute(async (req, res) => {
  const approvedSellerIds = await User.find({ role: 'seller', isSuspended: { $ne: true }, $or: [{ sellerApprovalStatus: 'approved' }, { sellerApprovalStatus: { $exists: false } }] }).distinct('_id');
  const filter = { isActive: true, sellerId: { $in: approvedSellerIds } };
  if (['fruits', 'vegetables', 'other'].includes(req.query.category)) filter.category = req.query.category;
  if (req.query.q !== undefined) {
    if (typeof req.query.q !== 'string' || !req.query.q.trim() || req.query.q.length > 80)
      return res.status(400).json({ error: 'Search text must be 1 to 80 characters.' });
    const expression = String(req.query.q).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.$or = [
      { name: { $regex: expression, $options: 'i' } },
      { description: { $regex: expression, $options: 'i' } }
    ];
  }
  const priceRange = {};
  for (const key of ['minPrice', 'maxPrice']) {
    if (req.query[key] === undefined) continue;
    if (typeof req.query[key] !== 'string' || req.query[key].trim() === '')
      return res.status(400).json({ error: 'Price filters must be non-negative numbers.' });
    const value = Number(req.query[key]);
    if (!Number.isFinite(value) || value < 0)
      return res.status(400).json({ error: 'Price filters must be non-negative numbers.' });
    priceRange[key === 'minPrice' ? '$gte' : '$lte'] = value;
  }
  if (priceRange.$gte !== undefined && priceRange.$lte !== undefined && priceRange.$gte > priceRange.$lte)
    return res.status(400).json({ error: 'Minimum price must not exceed maximum price.' });
  if (Object.keys(priceRange).length) filter.price = priceRange;
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const limit = Math.min(40, Math.max(1, Number.parseInt(req.query.limit, 10) || 12));
  const sort = req.query.sort === 'price-asc' ? { price: 1 } : req.query.sort === 'price-desc' ? { price: -1 } : { createdAt: -1 };
  const [items, total] = await Promise.all([
    Product.find(filter).populate('sellerId', 'name').sort(sort).skip((page - 1) * limit).limit(limit).lean(),
    Product.countDocuments(filter)
  ]);
  res.json({ items, page, pages: Math.ceil(total / limit), total });
}));
app.get('/api/products/:id', asyncRoute(async (req, res) => {
  if (!isObjectIdHex(req.params.id)) return res.status(400).json({ error: 'Enter a valid product ID.' });
  const product = await Product.findOne({ _id: req.params.id, isActive: true }).populate({ path: 'sellerId', match: { role: 'seller', isSuspended: { $ne: true }, $or: [{ sellerApprovalStatus: 'approved' }, { sellerApprovalStatus: { $exists: false } }] }, select: 'name' }).lean();
  if (!product?.sellerId) return res.status(404).json({ error: 'Product not found.' });
  res.json({ product });
}));
app.get('/api/seller/products', auth, allow('seller', 'admin'), asyncRoute(async (req, res) => {
  const filter = req.user.role === 'admin' ? {} : { sellerId: req.user.id };
  res.json({ items: await Product.find(filter).sort({ updatedAt: -1 }).lean() });
}));
app.post('/api/products', auth, allow('seller', 'admin'), approvedSeller, asyncRoute(async (req, res) => {
  const data = cleanProduct(req.body || {});
  if (!validProduct(data)) return res.status(400).json({ error: 'Check the product name, category, price, unit, stock and image URL.' });
  const product = await Product.create({ ...data, sellerId: req.user.id });
  res.status(201).json({ product });
}));
app.patch('/api/products/:id', auth, allow('seller', 'admin'), approvedSeller, asyncRoute(async (req, res) => {
  const product = await Product.findById(req.params.id);
  if (!product) return res.status(404).json({ error: 'Product not found.' });
  if (req.user.role !== 'admin' && String(product.sellerId) !== req.user.id) return res.status(403).json({ error: 'You can edit only your own listings.' });
  const data = cleanProduct({ ...product.toObject(), ...req.body });
  if (!validProduct(data)) return res.status(400).json({ error: 'Check the product name, category, price, unit, stock and image URL.' });
  Object.assign(product, data);
  if (typeof req.body?.isActive === 'boolean') product.isActive = req.body.isActive;
  await product.save();
  res.json({ product });
}));
app.delete('/api/products/:id', auth, allow('seller', 'admin'), approvedSeller, asyncRoute(async (req, res) => {
  const product = await Product.findById(req.params.id);
  if (!product) return res.status(404).json({ error: 'Product not found.' });
  if (req.user.role !== 'admin' && String(product.sellerId) !== req.user.id) return res.status(403).json({ error: 'You can deactivate only your own listings.' });
  product.isActive = false;
  await product.save();
  res.json({ message: 'Listing deactivated.' });
}));

app.get('/api/admin/overview', auth, adminOnly, asyncRoute(async (_req, res) => {
  const [customers, sellers, approvedSellerIds, totalOrders, pendingOrders] = await Promise.all([
    User.countDocuments({ role: 'customer' }), User.countDocuments({ role: 'seller' }),
    User.find({ role: 'seller', isSuspended: { $ne: true }, $or: [{ sellerApprovalStatus: 'approved' }, { sellerApprovalStatus: { $exists: false } }] }).distinct('_id'),
    Order.countDocuments(), Order.countDocuments({ status: 'Pending' })
  ]);
  const activeProducts = await Product.countDocuments({ isActive: true, sellerId: { $in: approvedSellerIds } });
  res.json({ customers, sellers, activeProducts, totalOrders, pendingOrders });
}));

app.get('/api/admin/users', auth, adminOnly, asyncRoute(async (req, res) => {
  const { page, limit } = adminPage(req.query);
  const filter = { role: { $in: ['customer', 'seller'] } };
  if (req.query.role !== undefined) {
    if (!['customer', 'seller'].includes(req.query.role)) return res.status(400).json({ error: 'Choose customer or seller.' });
    filter.role = req.query.role;
  }
  if (req.query.q !== undefined) {
    if (typeof req.query.q !== 'string' || req.query.q.length > 80) return res.status(400).json({ error: 'Search must be 80 characters or fewer.' });
    const expression = escapeRegex(req.query.q.trim());
    if (expression) filter.$or = [{ name: { $regex: expression, $options: 'i' } }, { email: { $regex: expression, $options: 'i' } }];
  }
  if (req.query.suspended !== undefined) {
    if (!['true', 'false'].includes(req.query.suspended)) return res.status(400).json({ error: 'Suspended filter must be true or false.' });
    if (req.query.suspended === 'true') filter.isSuspended = true;
    else filter.$and = [...(filter.$and || []), { $or: [{ isSuspended: false }, { isSuspended: { $exists: false } }] }];
  }
  const [items, total] = await Promise.all([
    User.find(filter).select(adminUserFields).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    User.countDocuments(filter)
  ]);
  res.json({ items, page, pages: Math.ceil(total / limit), total });
}));

app.patch('/api/admin/users/:id/suspension', auth, adminOnly, asyncRoute(async (req, res) => {
  if (!isObjectIdHex(req.params.id)) return res.status(400).json({ error: 'Enter a valid user ID.' });
  if (typeof req.body?.suspended !== 'boolean') return res.status(400).json({ error: 'Suspended must be true or false.' });
  const user = await User.findOneAndUpdate({ _id: req.params.id, role: { $in: ['customer', 'seller'] } }, { $set: { isSuspended: req.body.suspended } }, { new: true, runValidators: true }).select(adminUserFields).lean();
  if (!user) return res.status(404).json({ error: 'Customer or seller account not found.' });
  res.json({ user });
}));

app.patch('/api/admin/sellers/:id/approval', auth, adminOnly, asyncRoute(async (req, res) => {
  if (!isObjectIdHex(req.params.id)) return res.status(400).json({ error: 'Enter a valid seller ID.' });
  if (!['approved', 'rejected'].includes(req.body?.status)) return res.status(400).json({ error: 'Choose approved or rejected.' });
  const seller = await User.findOneAndUpdate({ _id: req.params.id, role: 'seller' }, { $set: { sellerApprovalStatus: req.body.status } }, { new: true, runValidators: true }).select(adminUserFields).lean();
  if (!seller) return res.status(404).json({ error: 'Seller account not found.' });
  res.json({ seller });
}));

app.get('/api/admin/products', auth, adminOnly, asyncRoute(async (req, res) => {
  const { page, limit } = adminPage(req.query);
  const filter = {};
  if (req.query.q !== undefined) {
    if (typeof req.query.q !== 'string' || req.query.q.length > 80) return res.status(400).json({ error: 'Search must be 80 characters or fewer.' });
    const expression = escapeRegex(req.query.q.trim());
    if (expression) filter.name = { $regex: expression, $options: 'i' };
  }
  if (req.query.category !== undefined) {
    if (!['fruits', 'vegetables', 'other'].includes(req.query.category)) return res.status(400).json({ error: 'Choose a valid product category.' });
    filter.category = req.query.category;
  }
  if (req.query.active !== undefined) {
    if (!['true', 'false'].includes(req.query.active)) return res.status(400).json({ error: 'Active filter must be true or false.' });
    filter.isActive = req.query.active === 'true';
  }
  const [items, total] = await Promise.all([
    Product.find(filter).populate('sellerId', 'name email sellerApprovalStatus isSuspended').sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    Product.countDocuments(filter)
  ]);
  res.json({ items, page, pages: Math.ceil(total / limit), total });
}));

app.patch('/api/admin/products/:id/active', auth, adminOnly, asyncRoute(async (req, res) => {
  if (!isObjectIdHex(req.params.id)) return res.status(400).json({ error: 'Enter a valid product ID.' });
  if (typeof req.body?.isActive !== 'boolean') return res.status(400).json({ error: 'isActive must be true or false.' });
  const product = await Product.findById(req.params.id);
  if (!product) return res.status(404).json({ error: 'Product not found.' });
  if (req.body.isActive) {
    const seller = await User.findOne({ _id: product.sellerId, role: 'seller', isSuspended: { $ne: true }, $or: [{ sellerApprovalStatus: 'approved' }, { sellerApprovalStatus: { $exists: false } }] }).select('_id');
    if (!seller) return res.status(409).json({ error: 'Products can be activated only for an active, approved seller.' });
  }
  product.isActive = req.body.isActive;
  await product.save();
  res.json({ product });
}));

app.get('/api/admin/orders', auth, adminOnly, asyncRoute(async (req, res) => {
  const { page, limit } = adminPage(req.query);
  const filter = {};
  if (req.query.status !== undefined) {
    if (!adminStatuses.includes(req.query.status)) return res.status(400).json({ error: 'Choose a valid order status.' });
    filter.status = req.query.status;
  }
  const [items, total] = await Promise.all([
    Order.find(filter).populate('customerId', 'name email').populate('sellerId', 'name email').sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    Order.countDocuments(filter)
  ]);
  res.json({ items: items.map(safeOrder), page, pages: Math.ceil(total / limit), total });
}));

app.post('/api/orders', auth, allow('customer'), asyncRoute(async (req, res) => {
  const body = req.body || {};
  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 50)
    return res.status(400).json({ error: 'Add between 1 and 50 order items.' });
  const deliveryAddress = typeof body.deliveryAddress === 'string' ? body.deliveryAddress.trim() : '';
  if (!deliveryAddress || deliveryAddress.length > 500)
    return res.status(400).json({ error: 'Enter a delivery address of at most 500 characters.' });
  const idempotencyKey = req.get('Idempotency-Key') || '';
  if (!/^[A-Za-z0-9._:-]{8,100}$/.test(idempotencyKey))
    return res.status(400).json({ error: 'Provide a valid Idempotency-Key header for this checkout.' });

  const quantities = new Map();
  for (const item of body.items) {
    const productId = String(item?.productId || '').toLowerCase();
    const quantity = item?.quantity;
    if (!isObjectIdHex(productId) || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 10000)
      return res.status(400).json({ error: 'Each item needs a valid product ID and a positive whole-number quantity.' });
    const combined = (quantities.get(productId) || 0) + quantity;
    if (!Number.isSafeInteger(combined) || combined > 10000)
      return res.status(400).json({ error: 'The combined quantity for a product is too large.' });
    quantities.set(productId, combined);
  }

  const existing = await Order.find({ customerId: req.user.id, idempotencyKey }).sort({ sellerId: 1 }).lean();
  if (existing.length) return res.status(200).json(orderReply(existing, existing[0].checkoutGroupId, true));

  const session = await mongoose.startSession();
  let createdOrders = [];
  let checkoutGroupId = '';
  try {
    await session.withTransaction(async () => {
      const products = await Product.find({ _id: { $in: [...quantities.keys()] } }).session(session).lean();
      if (products.length !== quantities.size) throw Object.assign(new Error('One or more products no longer exist.'), { statusCode: 404 });

      const bySeller = new Map();
      for (const product of products) {
        const quantity = quantities.get(String(product._id).toLowerCase());
        if (!product.isActive) throw Object.assign(new Error('One or more products are no longer available.'), { statusCode: 409 });
        if (product.stockQuantity < quantity) throw Object.assign(new Error('There is not enough stock for one or more products.'), { statusCode: 409 });

        const unitPricePaise = Math.round(Number(product.price) * 100);
        const lineTotalPaise = unitPricePaise * quantity;
        if (!Number.isSafeInteger(unitPricePaise) || !Number.isSafeInteger(lineTotalPaise))
          throw Object.assign(new Error('A product price is outside the supported range.'), { statusCode: 409 });
        const sellerId = String(product.sellerId);
        if (!bySeller.has(sellerId)) bySeller.set(sellerId, []);
        bySeller.get(sellerId).push({
          productId: product._id,
          productNameSnapshot: product.name,
          unitPriceSnapshot: unitPricePaise / 100,
          quantity,
          lineTotal: lineTotalPaise / 100
        });
      }

      for (const [productId, quantity] of quantities) {
        const update = await Product.updateOne(
          { _id: productId, isActive: true, stockQuantity: { $gte: quantity } },
          { $inc: { stockQuantity: -quantity } },
          { session }
        );
        if (update.modifiedCount !== 1)
          throw Object.assign(new Error('Stock changed during checkout. Please review your basket.'), { statusCode: 409 });
      }

      checkoutGroupId = randomUUID();
      const orderDocuments = [...bySeller.entries()].map(([sellerId, items]) => ({
        checkoutGroupId,
        customerId: req.user.id,
        sellerId,
        idempotencyKey,
        items,
        totalAmount: Math.round(items.reduce((sum, item) => sum + item.lineTotal, 0) * 100) / 100,
        deliveryAddress,
        status: 'Pending'
      }));
      createdOrders = await Order.create(orderDocuments, { session, ordered: true });
    });
  } catch (error) {
    if (error?.statusCode) return res.status(error.statusCode).json({ error: error.message });
    if (error?.code === 11000) {
      const replay = await Order.find({ customerId: req.user.id, idempotencyKey }).sort({ sellerId: 1 }).lean();
      if (replay.length) return res.status(200).json(orderReply(replay, replay[0].checkoutGroupId, true));
    }
    throw error;
  } finally {
    await session.endSession();
  }
  res.status(201).json(orderReply(createdOrders, checkoutGroupId));
}));

app.get('/api/orders/my', auth, allow('customer'), asyncRoute(async (req, res) => {
  const { page, limit } = orderPage(req.query);
  const filter = { customerId: req.user.id };
  const [items, total] = await Promise.all([
    Order.find(filter).populate('sellerId', 'name').sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    Order.countDocuments(filter)
  ]);
  res.json({ items: items.map(safeOrder), page, limit, pages: Math.ceil(total / limit), total });
}));

app.get('/api/seller/orders', auth, allow('seller'), asyncRoute(async (req, res) => {
  const { page, limit } = orderPage(req.query);
  const filter = { sellerId: req.user.id };
  if (req.query.status) {
    if (!orderStatuses.includes(req.query.status)) return res.status(400).json({ error: 'Choose a valid order status.' });
    filter.status = req.query.status;
  }
  const [items, total] = await Promise.all([
    Order.find(filter).populate('customerId', 'name').sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    Order.countDocuments(filter)
  ]);
  res.json({ items: items.map(safeOrder), page, limit, pages: Math.ceil(total / limit), total });
}));

app.patch('/api/orders/:id/status', auth, allow('seller'), asyncRoute(async (req, res) => {
  if (!isObjectIdHex(req.params.id)) return res.status(400).json({ error: 'Enter a valid order ID.' });
  const nextStatus = req.body?.status;
  if (!orderStatuses.includes(nextStatus)) return res.status(400).json({ error: 'Choose a valid order status.' });
  const order = await Order.findById(req.params.id);
  if (!order) return res.status(404).json({ error: 'Order not found.' });
  if (String(order.sellerId) !== req.user.id) return res.status(403).json({ error: 'You can update only orders for your listings.' });
  if (nextStatus === order.status) return res.json({ order: safeOrder(order) });
  if (!sellerStatusTransitions[order.status]?.includes(nextStatus))
    return res.status(409).json({ error: 'That order status change is not allowed.' });

  const updated = await Order.findOneAndUpdate(
    { _id: order._id, sellerId: req.user.id, status: order.status },
    { $set: { status: nextStatus } },
    { new: true, runValidators: true }
  );
  if (!updated) return res.status(409).json({ error: 'Order status changed; refresh and try again.' });
  res.json({ order: safeOrder(updated) });
}));

app.use((err, _req, res, _next) => {
  if (Number.isInteger(err?.statusCode)) return res.status(err.statusCode).json({ error: err.message });
  if (err?.code === 11000) return res.status(409).json({ error: 'That value is already in use.' });
  if (err?.name === 'ValidationError' || err?.name === 'CastError') return res.status(400).json({ error: 'The submitted information is not valid.' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

export { app };

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 4000;
  try {
    if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 24) throw new Error('Set JWT_SECRET to a random string of at least 24 characters.');
    if (!process.env.MONGODB_URI) throw new Error('Set MONGODB_URI before starting the server.');
    await mongoose.connect(process.env.MONGODB_URI);
    app.listen(port, '0.0.0.0', () => console.log(`FreshLink API listening on http://0.0.0.0:${port}`));
  } catch (error) {
    console.error(`FreshLink API could not start: ${error.message}`);
    process.exitCode = 1;
  }
}
