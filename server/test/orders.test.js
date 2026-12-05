import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { app } from '../src/index.js';
import { Order, Product, User } from '../src/models.js';

const testId = randomBytes(7).toString('hex');
const createdUsers = [];
const createdProducts = [];
let httpServer;
let baseUrl;
let customer, otherCustomer, sellerA, sellerB;
let productA, productB, lowStockProduct, contestedProduct;

const tokenFor = user => jwt.sign({ sub: String(user._id), role: user.role }, process.env.JWT_SECRET, { expiresIn: '10m' });
const authHeaders = user => ({ Authorization: `Bearer ${tokenFor(user)}` });
async function api(path, { method = 'GET', user, body, idempotencyKey } = {}) {
  const headers = { ...(user ? authHeaders(user) : {}) };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  });
  return { status: response.status, data: await response.json() };
}

before(async () => {
  if (!process.env.MONGODB_URI || !process.env.JWT_SECRET) throw new Error('Order API tests require configured server environment variables.');
  try { await mongoose.connect(process.env.MONGODB_URI); }
  catch { throw new Error('Order API test database connection failed; connection details withheld.'); }
  await Order.init();
  const testPasswordHash = await bcrypt.hash(randomBytes(24).toString('hex'), 4);

  [customer, otherCustomer, sellerA, sellerB] = await User.create([
    { name: 'Order Test Customer', email: `order.customer.${testId}@example.test`, passwordHash: testPasswordHash, role: 'customer' },
    { name: 'Order Test Other Customer', email: `order.other.${testId}@example.test`, passwordHash: testPasswordHash, role: 'customer' },
    { name: 'Order Test Seller A', email: `order.seller.a.${testId}@example.test`, passwordHash: testPasswordHash, role: 'seller' },
    { name: 'Order Test Seller B', email: `order.seller.b.${testId}@example.test`, passwordHash: testPasswordHash, role: 'seller' }
  ]);
  createdUsers.push(customer, otherCustomer, sellerA, sellerB);

  [productA, productB, lowStockProduct, contestedProduct] = await Product.create([
    { sellerId: sellerA._id, name: `Order Item A ${testId}`, description: 'Sweet orchard fruit for search checks.', category: 'fruits', price: 12.34, unit: 'per kg', stockQuantity: 10, harvestDate: new Date('2026-12-01T00:00:00.000Z'), bestBeforeDate: new Date('2026-12-12T00:00:00.000Z') },
    { sellerId: sellerB._id, name: `Order Item B ${testId}`, description: 'Fresh leafy vegetables.', category: 'vegetables', price: 7.5, unit: 'per bunch', stockQuantity: 5 },
    { sellerId: sellerA._id, name: `Order Low Stock ${testId}`, category: 'other', price: 2, unit: 'per item', stockQuantity: 1 },
    { sellerId: sellerA._id, name: `Order Contested Stock ${testId}`, category: 'fruits', price: 3, unit: 'per item', stockQuantity: 3 }
  ]);
  createdProducts.push(productA, productB, lowStockProduct, contestedProduct);

  httpServer = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    httpServer.once('listening', resolve);
    httpServer.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
});

after(async () => {
  if (httpServer) await new Promise(resolve => httpServer.close(resolve));
  if (mongoose.connection.readyState === 1) {
    const customerIds = createdUsers.map(user => user._id);
    const productIds = createdProducts.map(product => product._id);
    await Order.deleteMany({ customerId: { $in: customerIds } });
    await Product.deleteMany({ _id: { $in: productIds } });
    await User.deleteMany({ _id: { $in: customerIds } });
    await mongoose.disconnect();
  }
});

test('order API validates checkout, stock, idempotency, ownership, and seller status changes', async () => {
  const address = 'Test delivery address, no real personal data';
  const key = `order-test-${testId}-multi`;
  const successfulGroups = [];

  const indexes = await Order.collection.indexes();
  const hasIndex = (keys, unique = false) => indexes.some(index =>
    Object.entries(keys).every(([field, direction]) => index.key[field] === direction) && (!unique || index.unique === true)
  );
  assert.ok(hasIndex({ checkoutGroupId: 1 }), 'checkout group index exists');
  assert.ok(hasIndex({ customerId: 1, createdAt: -1 }), 'customer order-history index exists');
  assert.ok(hasIndex({ sellerId: 1, status: 1, createdAt: -1 }), 'seller order-management index exists');
  assert.ok(hasIndex({ customerId: 1, idempotencyKey: 1, sellerId: 1 }, true), 'idempotency uniqueness index exists');

  const unauthenticated = await api('/api/orders', { method: 'POST', body: { items: [], deliveryAddress: address } });
  assert.equal(unauthenticated.status, 401, 'checkout requires a signed-in account');
  const sellerCheckout = await api('/api/orders', { method: 'POST', user: sellerA, idempotencyKey: `order-test-${testId}-role`, body: { items: [{ productId: productA.id, quantity: 1 }], deliveryAddress: address } });
  assert.equal(sellerCheckout.status, 403, 'sellers cannot place customer orders');

  const invalidQuantity = await api('/api/orders', {
    method: 'POST', user: customer, idempotencyKey: `order-test-${testId}-invalid`,
    body: { items: [{ productId: productA.id, quantity: 0 }], deliveryAddress: address }
  });
  assert.equal(invalidQuantity.status, 400, 'quantities must be positive whole numbers');
  const invalidProductId = await api('/api/orders', {
    method: 'POST', user: customer, idempotencyKey: `order-test-${testId}-bad-id`,
    body: { items: [{ productId: 'not-an-object-id', quantity: 1 }], deliveryAddress: address }
  });
  assert.equal(invalidProductId.status, 400, 'product IDs must be 24-character ObjectId hex strings');
  const missingKey = await api('/api/orders', { method: 'POST', user: customer, body: { items: [{ productId: productA.id, quantity: 1 }], deliveryAddress: address } });
  assert.equal(missingKey.status, 400, 'checkout requires an idempotency key');

  const placed = await api('/api/orders', {
    method: 'POST', user: customer, idempotencyKey: key,
    body: {
      items: [
        { productId: productA.id, quantity: 1, unitPrice: 0, sellerId: String(sellerB._id) },
        { productId: productA.id, quantity: 1 },
        { productId: productB.id, quantity: 1, unitPrice: 999 }
      ],
      deliveryAddress: address,
      totalAmount: 0,
      customerId: String(otherCustomer._id)
    }
  });
  assert.equal(placed.status, 201, 'valid multi-seller checkout is created');
  assert.equal(placed.data.orders.length, 2, 'checkout is split into seller-scoped orders');
  assert.equal(new Set(placed.data.orders.map(order => order.checkoutGroupId)).size, 1, 'seller orders share a checkout group');
  assert.equal(placed.data.totalAmount, 32.18, 'server recomputes the total from current product prices and quantities');
  const orderA = placed.data.orders.find(order => String(order.sellerId) === String(sellerA._id));
  const orderB = placed.data.orders.find(order => String(order.sellerId) === String(sellerB._id));
  assert.ok(orderA && orderB, 'seller IDs come from the product records');
  assert.equal(orderA.items.length, 1, 'duplicate product lines are combined');
  assert.equal(orderA.items[0].quantity, 2);
  assert.equal(orderA.items[0].unitPriceSnapshot, 12.34, 'client prices are ignored');
  assert.equal(orderA.totalAmount, 24.68);
  assert.equal(orderB.totalAmount, 7.5);
  assert.equal(placed.data.totalAmount, 32.18);
  assert.equal(orderA.status, 'Pending');
  assert.equal(Object.hasOwn(orderA, 'idempotencyKey'), false, 'idempotency key is not returned');
  successfulGroups.push(orderA.checkoutGroupId);
  assert.equal((await Product.findById(productA._id).select('stockQuantity')).stockQuantity, 8);
  assert.equal((await Product.findById(productB._id).select('stockQuantity')).stockQuantity, 4);

  const replay = await api('/api/orders', {
    method: 'POST', user: customer, idempotencyKey: key,
    body: { items: [{ productId: productA.id, quantity: 2 }], deliveryAddress: address }
  });
  assert.equal(replay.status, 200, 'retry returns the original checkout');
  assert.equal(replay.data.replayed, true);
  assert.equal(replay.data.checkoutGroupId, placed.data.checkoutGroupId);
  assert.equal(await Order.countDocuments({ customerId: customer._id }), 2, 'retry creates no duplicate orders');
  assert.equal((await Product.findById(productA._id).select('stockQuantity')).stockQuantity, 8, 'retry does not decrement stock again');

  const lowStock = await api('/api/orders', {
    method: 'POST', user: customer, idempotencyKey: `order-test-${testId}-low-stock`,
    body: { items: [{ productId: productA.id, quantity: 1 }, { productId: lowStockProduct.id, quantity: 2 }], deliveryAddress: address }
  });
  assert.equal(lowStock.status, 409, 'insufficient stock is rejected');
  assert.equal((await Product.findById(productA._id).select('stockQuantity')).stockQuantity, 8, 'failed checkout changes no earlier product stock');
  assert.equal(await Order.countDocuments({ customerId: customer._id }), 2, 'failed checkout creates no orders');

  const concurrent = await Promise.all([
    api('/api/orders', { method: 'POST', user: customer, idempotencyKey: `order-test-${testId}-race-a`, body: { items: [{ productId: contestedProduct.id, quantity: 2 }], deliveryAddress: address } }),
    api('/api/orders', { method: 'POST', user: customer, idempotencyKey: `order-test-${testId}-race-b`, body: { items: [{ productId: contestedProduct.id, quantity: 2 }], deliveryAddress: address } })
  ]);
  assert.deepEqual(concurrent.map(result => result.status).sort(), [201, 409], 'only one simultaneous checkout can claim the available stock');
  assert.equal((await Product.findById(contestedProduct._id).select('stockQuantity')).stockQuantity, 1, 'concurrent checkouts cannot oversell');
  const raceOrders = await Order.find({ customerId: customer._id, 'items.productId': contestedProduct._id });
  assert.equal(raceOrders.length, 1, 'only one concurrent order is stored');

  const otherPlaced = await api('/api/orders', {
    method: 'POST', user: otherCustomer, idempotencyKey: `order-test-${testId}-other-customer`,
    body: { items: [{ productId: lowStockProduct.id, quantity: 1 }], deliveryAddress: address }
  });
  assert.equal(otherPlaced.status, 201, 'the second customer can place a separate order');

  const customerOrders = await api('/api/orders/my', { user: customer });
  assert.equal(customerOrders.status, 200);
  assert.ok(customerOrders.data.items.every(order => String(order.customerId) === String(customer._id)));
  assert.ok(customerOrders.data.items.some(order => String(order._id) === String(orderA._id)), 'Customer A receives their own order');
  assert.ok(!customerOrders.data.items.some(order => String(order._id) === String(otherPlaced.data.orders[0]._id)), 'Customer A does not receive Customer B order');
  const historyOrderA = customerOrders.data.items.find(order => String(order._id) === String(orderA._id));
  assert.ok(historyOrderA, 'customer history includes the customer order');
  assert.equal(historyOrderA.sellerId.name, sellerA.name, 'history includes the database seller name');
  assert.equal(historyOrderA.items[0].productNameSnapshot, productA.name, 'history uses the stored product-name snapshot');
  assert.equal(historyOrderA.items[0].quantity, 2, 'history includes the ordered quantity');
  assert.equal(historyOrderA.items[0].unitPriceSnapshot, 12.34, 'history includes the stored unit price');
  assert.equal(historyOrderA.items[0].lineTotal, 24.68, 'history includes the stored line total');
  assert.equal(historyOrderA.totalAmount, 24.68, 'history includes the stored order total');
  assert.ok(historyOrderA.createdAt, 'history includes the database order date');
  const otherOrders = await api('/api/orders/my', { user: otherCustomer });
  assert.equal(otherOrders.status, 200);
  assert.ok(otherOrders.data.items.some(order => String(order._id) === String(otherPlaced.data.orders[0]._id)), 'Customer B receives their own distinct order');
  assert.ok(!otherOrders.data.items.some(order => String(order._id) === String(orderA._id)), 'Customer B does not receive Customer A order');
  assert.equal(otherOrders.data.items[0].items[0].productNameSnapshot, lowStockProduct.name, 'Customer B history contains their stored product snapshot');
  assert.equal((await api('/api/orders/my', { user: sellerA })).status, 403, 'seller cannot access customer order history route');

  const sellerAOrders = await api('/api/seller/orders', { user: sellerA });
  const sellerBOrders = await api('/api/seller/orders', { user: sellerB });
  assert.equal(sellerAOrders.status, 200);
  assert.equal(sellerBOrders.status, 200);
  assert.ok(sellerAOrders.data.items.every(order => String(order.sellerId) === String(sellerA._id)));
  assert.ok(sellerBOrders.data.items.every(order => String(order.sellerId) === String(sellerB._id)));
  assert.equal((await api('/api/seller/orders', { user: customer })).status, 403, 'customer cannot access seller order management');
  const forbiddenUpdate = await api(`/api/orders/${orderB._id}/status`, { method: 'PATCH', user: sellerA, body: { status: 'Confirmed' } });
  assert.equal(forbiddenUpdate.status, 403, 'seller cannot update another seller order');
  const customerUpdate = await api(`/api/orders/${orderA._id}/status`, { method: 'PATCH', user: customer, body: { status: 'Confirmed' } });
  assert.equal(customerUpdate.status, 403, 'customer cannot update seller order status');

  const confirmed = await api(`/api/orders/${orderA._id}/status`, { method: 'PATCH', user: sellerA, body: { status: 'Confirmed' } });
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.data.order.status, 'Confirmed');
  const invalidTransition = await api(`/api/orders/${orderA._id}/status`, { method: 'PATCH', user: sellerA, body: { status: 'Delivered' } });
  assert.equal(invalidTransition.status, 409, 'seller cannot skip fulfillment states');
  const invalidStatus = await api(`/api/orders/${orderA._id}/status`, { method: 'PATCH', user: sellerA, body: { status: 'Unknown' } });
  assert.equal(invalidStatus.status, 400);
  const filtered = await api('/api/seller/orders?status=Confirmed&page=1&limit=5', { user: sellerA });
  assert.equal(filtered.status, 200);
  assert.ok(filtered.data.items.every(order => order.status === 'Confirmed'));
});

test('marketplace API supports search, categories, price range, sorting, pagination, and product details', async () => {
  const search = await api('/api/products?q=orchard');
  assert.equal(search.status, 200);
  assert.ok(search.data.items.some(product => product._id === String(productA._id)), 'search checks product descriptions');

  const category = await api(`/api/products?q=${encodeURIComponent(testId)}&category=vegetables`);
  assert.equal(category.status, 200);
  assert.ok(category.data.items.length > 0);
  assert.ok(category.data.items.every(product => product.category === 'vegetables'));

  const priceRange = await api(`/api/products?q=${encodeURIComponent(testId)}&minPrice=5&maxPrice=13`);
  assert.equal(priceRange.status, 200);
  assert.deepEqual(priceRange.data.items.map(product => product.price).sort((a, b) => a - b), [7.5, 12.34]);
  assert.equal((await api(`/api/products?q=${encodeURIComponent(testId)}&minPrice=14&maxPrice=3`)).status, 400);
  assert.equal((await api(`/api/products?q=${encodeURIComponent(testId)}&maxPrice=invalid`)).status, 400);
  assert.equal((await api(`/api/products?q=${'x'.repeat(81)}`)).status, 400);

  const pageOne = await api(`/api/products?q=${encodeURIComponent(testId)}&sort=price-asc&page=1&limit=2`);
  const pageTwo = await api(`/api/products?q=${encodeURIComponent(testId)}&sort=price-asc&page=2&limit=2`);
  assert.equal(pageOne.status, 200);
  assert.equal(pageTwo.status, 200);
  assert.deepEqual(pageOne.data.items.map(product => product.price), [2, 3]);
  assert.deepEqual(pageTwo.data.items.map(product => product.price), [7.5, 12.34]);
  assert.equal(pageOne.data.pages, 2);
  assert.equal(pageTwo.data.page, 2);

  const detail = await api(`/api/products/${productA._id}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.data.product.name, productA.name);
  assert.equal(detail.data.product.sellerId.name, sellerA.name);
  assert.equal(detail.data.product.harvestDate, '2026-12-01T00:00:00.000Z');
  assert.equal(detail.data.product.bestBeforeDate, '2026-12-12T00:00:00.000Z');
  assert.ok(detail.data.product.stockQuantity > 0);
});
