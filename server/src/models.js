import mongoose from 'mongoose';

const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 100 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true },
  role: { type: String, enum: ['customer', 'seller', 'admin'], default: 'customer' },
  preferredLanguage: { type: String, enum: ['en', 'kn', 'hi'], default: 'en' },
  isSuspended: { type: Boolean, default: false },
  // Existing sellers stay approved; registration explicitly marks new sellers pending.
  sellerApprovalStatus: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'approved' }
}, { timestamps: true });

const productSchema = new mongoose.Schema({
  sellerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 120 },
  description: { type: String, trim: true, maxlength: 2000, default: '' },
  category: { type: String, enum: ['fruits', 'vegetables', 'other'], required: true },
  imageUrl: { type: String, trim: true, default: '' },
  price: { type: Number, required: true, min: 0 },
  unit: { type: String, required: true, trim: true, maxlength: 30 },
  stockQuantity: { type: Number, required: true, min: 0 },
  isActive: { type: Boolean, default: true },
  harvestDate: Date,
  bestBeforeDate: Date
}, { timestamps: true });

const orderItemSchema = new mongoose.Schema({
  productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
  productNameSnapshot: { type: String, required: true, trim: true, maxlength: 120 },
  unitPriceSnapshot: { type: Number, required: true, min: 0 },
  quantity: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  lineTotal: { type: Number, required: true, min: 0 }
}, { _id: false });

const orderSchema = new mongoose.Schema({
  checkoutGroupId: { type: String, required: true },
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  sellerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  // Required client-generated key prevents a retried checkout from decrementing stock twice.
  idempotencyKey: { type: String, required: true, maxlength: 100 },
  items: { type: [orderItemSchema], required: true, validate: items => items.length > 0 },
  totalAmount: { type: Number, required: true, min: 0 },
  deliveryAddress: { type: String, required: true, trim: true, maxlength: 500 },
  status: { type: String, enum: ['Pending', 'Confirmed', 'Packed', 'Out for Delivery', 'Delivered', 'Cancelled'], default: 'Pending', required: true }
}, { timestamps: true });

orderSchema.index({ checkoutGroupId: 1 });
orderSchema.index({ customerId: 1, createdAt: -1 });
orderSchema.index({ sellerId: 1, status: 1, createdAt: -1 });
orderSchema.index({ customerId: 1, idempotencyKey: 1, sellerId: 1 }, { unique: true });

export const User = mongoose.model('User', userSchema);
export const Product = mongoose.model('Product', productSchema);
export const Order = mongoose.model('Order', orderSchema);
