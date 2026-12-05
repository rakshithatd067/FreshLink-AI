import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { app } from '../src/index.js';
import { Order, Product, User } from '../src/models.js';

const runId = randomBytes(7).toString('hex');
const password = randomBytes(24).toString('hex');
let server, baseUrl, admin, customer, pendingSeller, approvedSeller, legacyCustomerId, customerProduct, sellerProduct, pendingProduct, createdSellerProduct, order;
const tokenFor = (user, role = user.role) => jwt.sign({ sub: String(user._id), role }, process.env.JWT_SECRET, { expiresIn: '10m' });
async function api(path, { user, role, method = 'GET', body } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { ...(user ? { Authorization: `Bearer ${tokenFor(user, role)}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  return { status: response.status, data: await response.json() };
}

before(async () => {
  if (!process.env.MONGODB_URI || !process.env.JWT_SECRET) throw new Error('Admin API tests require configured server environment variables.');
  try { await mongoose.connect(process.env.MONGODB_URI); }
  catch { throw new Error('Admin API test database connection failed; connection details withheld.'); }
  const passwordHash = await bcrypt.hash(password, 4);
  [admin, customer, pendingSeller, approvedSeller] = await User.create([
    { name: `Admin ${runId}`, email: `admin.${runId}@example.test`, passwordHash, role: 'admin' },
    { name: `Customer ${runId}`, email: `customer.${runId}@example.test`, passwordHash, role: 'customer' },
    { name: `Pending Seller ${runId}`, email: `pending.${runId}@example.test`, passwordHash, role: 'seller', sellerApprovalStatus: 'pending' },
    { name: `Approved Seller ${runId}`, email: `approved.${runId}@example.test`, passwordHash, role: 'seller', sellerApprovalStatus: 'approved' }
  ]);
  legacyCustomerId = new mongoose.Types.ObjectId();
  await User.collection.insertOne({ _id: legacyCustomerId, name: `Legacy Customer ${runId}`, email: `legacy.${runId}@example.test`, passwordHash, role: 'customer', createdAt: new Date() });
  [customerProduct, sellerProduct, pendingProduct] = await Product.create([
    { sellerId: approvedSeller._id, name: `Customer Product ${runId}`, category: 'fruits', price: 10, unit: 'each', stockQuantity: 4 },
    { sellerId: approvedSeller._id, name: `Seller Product ${runId}`, category: 'vegetables', price: 20, unit: 'each', stockQuantity: 3, isActive: false },
    { sellerId: pendingSeller._id, name: `Pending Product ${runId}`, category: 'other', price: 5, unit: 'each', stockQuantity: 2 }
  ]);
  order = await Order.create({ checkoutGroupId: `admin-test-${runId}`, customerId: customer._id, sellerId: approvedSeller._id, idempotencyKey: `admin-${runId}`, items: [{ productId: customerProduct._id, productNameSnapshot: customerProduct.name, unitPriceSnapshot: 10, quantity: 1, lineTotal: 10 }], totalAmount: 10, deliveryAddress: 'Test address', status: 'Pending' });
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  if (mongoose.connection.readyState === 1) {
    const ids = [...[admin, customer, pendingSeller, approvedSeller].filter(Boolean).map(user => user._id), legacyCustomerId].filter(Boolean);
    const productIds = [customerProduct, sellerProduct, pendingProduct].filter(Boolean).map(product => product._id);
    await Order.deleteMany({ checkoutGroupId: `admin-test-${runId}` });
    await Product.deleteMany({ _id: { $in: [...productIds, createdSellerProduct?._id].filter(Boolean) } });
    await User.deleteMany({ _id: { $in: ids } });
    await mongoose.disconnect();
  }
});

test('admin dashboard APIs enforce role checks, seller review, suspension, product actions, and order filtering', async () => {
  const adminLogin = await api('/api/auth/login', { method: 'POST', body: { email: admin.email, password } });
  assert.equal(adminLogin.status, 200);
  assert.equal(adminLogin.data.user.role, 'admin');

  const publicAdminRegistration = await api('/api/auth/register', { method: 'POST', body: { name: 'Not Admin', email: `public-admin.${runId}@example.test`, password, role: 'admin' } });
  assert.equal(publicAdminRegistration.status, 400, 'public registration cannot create an admin');
  assert.equal((await api('/api/admin/overview')).status, 401);
  assert.equal((await api('/api/admin/overview', { user: customer, role: 'admin' })).status, 403, 'token role claims do not override the database role');
  assert.equal((await api('/api/admin/overview', { user: pendingSeller })).status, 403);

  const overview = await api('/api/admin/overview', { user: admin });
  assert.equal(overview.status, 200);
  for (const key of ['customers', 'sellers', 'activeProducts', 'totalOrders', 'pendingOrders']) assert.ok(Number.isInteger(overview.data[key]));
  const users = await api(`/api/admin/users?role=customer&q=${encodeURIComponent(runId)}`, { user: admin });
  assert.equal(users.status, 200);
  assert.equal(users.data.items[0].email, customer.email);
  assert.equal(Object.hasOwn(users.data.items[0], 'passwordHash'), false);
  const activeAccounts = await api(`/api/admin/users?role=customer&suspended=false&q=${encodeURIComponent(runId)}`, { user: admin });
  assert.ok(activeAccounts.data.items.some(user => String(user._id) === String(legacyCustomerId)), 'legacy accounts without isSuspended remain in the active filter');

  const suspended = await api(`/api/admin/users/${customer.id}/suspension`, { user: admin, method: 'PATCH', body: { suspended: true } });
  assert.equal(suspended.status, 200);
  assert.equal((await api('/api/auth/me', { user: customer })).status, 403, 'suspension revokes existing bearer access');
  assert.equal((await api('/api/auth/login', { method: 'POST', body: { email: customer.email, password } })).status, 403, 'suspended user cannot sign in');
  const reactivated = await api(`/api/admin/users/${customer.id}/suspension`, { user: admin, method: 'PATCH', body: { suspended: false } });
  assert.equal(reactivated.status, 200);
  assert.equal((await api('/api/auth/login', { method: 'POST', body: { email: customer.email, password } })).status, 200);

  assert.equal((await api('/api/products', { user: pendingSeller, method: 'POST', body: { name: 'Blocked', category: 'fruits', price: 1, unit: 'each', stockQuantity: 1 } })).status, 403);
  const approved = await api(`/api/admin/sellers/${pendingSeller.id}/approval`, { user: admin, method: 'PATCH', body: { status: 'approved' } });
  assert.equal(approved.status, 200);
  const sellerCreated = await api('/api/products', { user: pendingSeller, method: 'POST', body: { name: `Approved Listing ${runId}`, category: 'fruits', price: 1, unit: 'each', stockQuantity: 1 } });
  assert.equal(sellerCreated.status, 201);
  createdSellerProduct = sellerCreated.data.product;
  const rejected = await api(`/api/admin/sellers/${pendingSeller.id}/approval`, { user: admin, method: 'PATCH', body: { status: 'rejected' } });
  assert.equal(rejected.status, 200);
  assert.equal((await api('/api/products', { user: pendingSeller, method: 'POST', body: { name: 'Rejected Listing', category: 'fruits', price: 1, unit: 'each', stockQuantity: 1 } })).status, 403);
  const publicProducts = await api(`/api/products?q=${encodeURIComponent(`Pending Product ${runId}`)}`);
  assert.equal(publicProducts.data.total, 0, 'unapproved sellers products are not visible in marketplace browse');

  const productDeactivated = await api(`/api/admin/products/${customerProduct.id}/active`, { user: admin, method: 'PATCH', body: { isActive: false } });
  assert.equal(productDeactivated.status, 200);
  const productActivated = await api(`/api/admin/products/${customerProduct.id}/active`, { user: admin, method: 'PATCH', body: { isActive: true } });
  assert.equal(productActivated.status, 200);
  const blockedActivation = await api(`/api/admin/products/${pendingProduct.id}/active`, { user: admin, method: 'PATCH', body: { isActive: true } });
  assert.equal(blockedActivation.status, 409);

  const pendingOrders = await api('/api/admin/orders?status=Pending', { user: admin });
  assert.equal(pendingOrders.status, 200);
  assert.ok(pendingOrders.data.items.some(item => String(item._id) === String(order._id)));
  assert.equal((await api('/api/admin/orders?status=unknown', { user: admin })).status, 400);
  assert.equal((await api(`/api/orders/${order.id}/status`, { user: admin, method: 'PATCH', body: { status: 'Delivered' } })).status, 403, 'admin view does not grant seller order transition permissions');
});
