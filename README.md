# FreshLink AI

A phased marketplace project connecting customers with local farmers and fresh-product sellers. The current build includes customer and seller accounts, a searchable marketplace, seller listing and order management, a persistent basket, and demo Cash on Delivery checkout.

## Technology Stack

- **Frontend:** React, Vite, JavaScript, CSS
- **Backend:** Node.js, Express.js
- **Database:** MongoDB, Mongoose

## Requirements

- Node.js 20 or later and npm
- MongoDB running locally, or a MongoDB connection string

## Start locally

1. Copy `.env.example` to `server/.env` and set `MONGODB_URI` and a private `JWT_SECRET` (at least 24 characters).
2. Install dependencies from the project root: `npm install`, `npm install --prefix server`, and `npm install --prefix client`.
3. Add sample listings: `npm run seed`.
4. Start both apps: `npm run dev`.
5. Open `http://localhost:5173`. The backend defaults to port **4000** when `PORT` is not configured. You can set `PORT=5000` in `server/.env` if desired; keep `VITE_API_URL` in `client/.env.local` pointed at the same backend port (the frontend default is `http://localhost:5000/api`).

When the API is hosted elsewhere, copy `client/.env.example` to `client/.env.local` and set `VITE_API_URL`. The seed command creates a demo seller and sample products. Do not use its demo account on a shared deployment.

## Verification

Run the Atlas-backed API suite with `npm test` from `server/`; it requires the server environment configuration and a network path that can complete MongoDB TLS connections. Run the frontend production build with `npm run build` from `client/`.

## Current scope

Customers can search, filter, and browse available listings. Their basket stores product IDs and quantities in browser storage, refreshes current prices and stock, and supports quantity changes and removal. Signed-in customers can place seller-scoped orders through demo Cash on Delivery checkout and review their own paginated order history and order details. The server calculates order prices and totals and checks stock inside its transaction. Sellers can register, manage their own products, and manage orders containing their products. New seller applications require admin approval before their listings can be created or updated; existing sellers remain approved when upgrading this schema. The seller order screen supports status filtering and pagination and offers only API-allowed status changes. Customer and seller APIs retain their role and ownership checks.

An admin dashboard provides marketplace totals, customer and seller search, account suspension/reactivation, seller application approval/rejection, product activation/deactivation, and filtered order review. Admin APIs check the current database role on every request; changing a role field in a client token does not grant admin access. Suspended accounts cannot sign in or use authenticated endpoints. There is no public admin registration, admin seed account, or hardcoded admin credential. Provision an initial administrator through a trusted, access-controlled database operator process; do not expose that process or its credentials in this repository.

Nutrition, AI chat, voice, forecasting, and discount suggestions are later phases. Product image URLs are optional; the app uses original CSS illustrations when no image is supplied. Checkout is a demo Cash on Delivery flow only; it does not integrate a payment provider or collect card details.

## API outline

- `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`
- `GET /api/products`, `GET /api/products/:id`
- `POST /api/products`, `PATCH /api/products/:id`, `DELETE /api/products/:id` (seller/admin; ownership checked)
- `GET /api/seller/products` (seller/admin)
- `POST /api/orders` (customer; requires `Idempotency-Key` and `{ items: [{ productId, quantity }], deliveryAddress }`)
- `GET /api/orders/my` (customer's own orders, paginated)
- `GET /api/seller/orders` (seller's own orders, paginated; optional `status` filter)
- `PATCH /api/orders/:id/status` (own seller order; allowed fulfillment transitions only)
- `GET /api/health`
- `GET /api/admin/overview` (admin)
- `GET /api/admin/users?role=customer|seller&q=...&suspended=true|false` (admin, paginated)
- `PATCH /api/admin/users/:id/suspension` with `{ suspended: boolean }` (admin)
- `PATCH /api/admin/sellers/:id/approval` with `{ status: "approved"|"rejected" }` (admin)
- `GET /api/admin/products?q=...&category=...&active=true|false` (admin, paginated)
- `PATCH /api/admin/products/:id/active` with `{ isActive: boolean }` (admin)
- `GET /api/admin/orders?status=...` (admin, paginated; order details included)

Seller order management uses `GET /api/seller/orders` for the signed-in seller's orders, with optional status filtering and pagination. Sellers can move Pending orders to Confirmed or Cancelled, Confirmed orders to Packed or Cancelled, Packed orders to Out for Delivery, and Out for Delivery orders to Delivered. The API checks seller ownership and allowed transitions on every update. The seller screen includes refresh, loading, empty, and retry states.

Protected endpoints require `Authorization: Bearer <token>`. Errors use JSON such as `{"error":"..."}` with standard HTTP status codes. Product lists accept `q`, `category`, `minPrice`, `maxPrice`, `sort`, `page`, and `limit` query parameters.

Order prices, line totals, totals, and seller assignments are calculated from current database product records, not browser values. A checkout with products from multiple sellers creates seller-scoped orders that share a `checkoutGroupId`. Stock updates and order creation run in a MongoDB transaction. Retrying a checkout with the same customer and `Idempotency-Key` returns the existing orders without decrementing stock again. Demo checkout does not collect payment-card details.

Customer order history uses `GET /api/orders/my`, which returns only orders belonging to the authenticated customer and supports `page` and `limit`. History cards and the order-details view display stored product/price snapshots, seller name, order date, and total. The UI maps backend statuses to customer-facing labels: Pending → Placed, Confirmed → Confirmed, Packed → Processing, Out for Delivery → Shipped, Delivered → Delivered, and Cancelled → Cancelled.
