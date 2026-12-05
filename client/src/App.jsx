import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowRight, ArrowUpRight, Check, ChevronDown, CircleUserRound, Leaf, LogOut, Menu, Search, ShoppingBasket, SlidersHorizontal, Sprout, X } from 'lucide-react';
import AdminDashboard from './AdminDashboard.jsx';

const API = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';
const tokenKey = 'freshlink-token';
const cartKey = 'freshlink-cart';
const orderStatusLabels = { Pending: 'Placed', Confirmed: 'Confirmed', Packed: 'Processing', 'Out for Delivery': 'Shipped', Delivered: 'Delivered', Cancelled: 'Cancelled' };
const sellerOrderTransitions = { Pending: ['Confirmed', 'Cancelled'], Confirmed: ['Packed', 'Cancelled'], Packed: ['Out for Delivery'], 'Out for Delivery': ['Delivered'], Delivered: [], Cancelled: [] };
const orderStatusClass = (status) => (orderStatusLabels[status] || 'Unknown').toLowerCase().replace(/[^a-z]+/g, '-');
const readStoredCart = () => {
  try {
    const saved = JSON.parse(localStorage.getItem(cartKey) || '{}');
    return Object.fromEntries(Object.entries(saved).filter(([id, item]) => /^[a-f\d]{24}$/i.test(id) && Number.isSafeInteger(item?.qty) && item.qty > 0 && item.qty <= 10000).map(([id, item]) => [id, { product: null, qty: item.qty }]));
  } catch { return {}; }
};
const formatDate = (value) => {
  if (!value) return 'Not provided';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Not provided' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date);
};
const formatDateTime = (value) => {
  if (!value) return 'Date unavailable';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Date unavailable' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
};
const money = (v) => `â‚¹${Number(v).toFixed(0)}`;
const moneyExact = (v) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2 }).format(Number(v) || 0);

function App() {
  const [user, setUser] = useState(null), [token, setToken] = useState(localStorage.getItem(tokenKey) || '');
  const [products, setProducts] = useState([]), [query, setQuery] = useState(''), [category, setCategory] = useState('all'), [sort, setSort] = useState('newest'), [minPrice, setMinPrice] = useState(''), [maxPrice, setMaxPrice] = useState(''), [page, setPage] = useState(1), [pageInfo, setPageInfo] = useState({ pages: 0, total: 0 });
  const [mode, setMode] = useState('browse'), [authMode, setAuthMode] = useState('login'), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false);
  const [productsLoading, setProductsLoading] = useState(true), [productsError, setProductsError] = useState('');
  const [selectedProductId, setSelectedProductId] = useState(''), [detailProduct, setDetailProduct] = useState(null), [detailLoading, setDetailLoading] = useState(false), [detailError, setDetailError] = useState(''), [detailReload, setDetailReload] = useState(0);
  const [cart, setCart] = useState(readStoredCart), [cartRefreshing, setCartRefreshing] = useState(false), [cartError, setCartError] = useState('');
  const [checkoutAddress, setCheckoutAddress] = useState(''), [checkoutError, setCheckoutError] = useState(''), [checkoutBusy, setCheckoutBusy] = useState(false), [orderConfirmation, setOrderConfirmation] = useState(null);
  const [customerOrders, setCustomerOrders] = useState([]), [ordersLoading, setOrdersLoading] = useState(false), [ordersError, setOrdersError] = useState(''), [ordersPage, setOrdersPage] = useState(1), [ordersPageInfo, setOrdersPageInfo] = useState({ pages: 0, total: 0 }), [selectedOrder, setSelectedOrder] = useState(null);
  const [sellerOrders, setSellerOrders] = useState([]), [sellerOrdersLoading, setSellerOrdersLoading] = useState(false), [sellerOrdersError, setSellerOrdersError] = useState(''), [sellerOrdersPage, setSellerOrdersPage] = useState(1), [sellerOrdersPageInfo, setSellerOrdersPageInfo] = useState({ pages: 0, total: 0 }), [sellerOrderFilter, setSellerOrderFilter] = useState(''), [updatingOrderId, setUpdatingOrderId] = useState('');
  const checkoutSubmitting = useRef(false), checkoutAttempt = useRef(null);
  const [sellerProducts, setSellerProducts] = useState([]), [showMobileNav, setShowMobileNav] = useState(false), [productModal, setProductModal] = useState(false), [editing, setEditing] = useState(null);
  const [form, setForm] = useState({ name: '', description: '', category: 'fruits', price: '', unit: 'per kg', stockQuantity: '', imageUrl: '' });

  const request = async (path, options = {}) => {
    const response = await fetch(`${API}${path}`, { ...options, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...options.headers } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) { const error = new Error(data.error || 'Request failed.'); error.status = response.status; throw error; }
    return data;
  };
  const loadProducts = async (signal) => {
    const minimum = minPrice === '' ? undefined : Number(minPrice);
    const maximum = maxPrice === '' ? undefined : Number(maxPrice);
    if (minimum !== undefined && maximum !== undefined && minimum > maximum) {
      setProducts([]); setPageInfo({ pages: 0, total: 0 }); setProductsError('Minimum price must not exceed maximum price.'); setProductsLoading(false); return;
    }
    const params = new URLSearchParams({ page: String(page), limit: '12', sort });
    if (query.trim()) params.set('q', query.trim());
    if (category !== 'all') params.set('category', category);
    if (minPrice !== '') params.set('minPrice', minPrice);
    if (maxPrice !== '') params.set('maxPrice', maxPrice);
    setProductsLoading(true); setProductsError('');
    try {
      const data = await request(`/products?${params}`, { signal });
      setProducts(data.items || []); setPageInfo({ pages: data.pages || 0, total: data.total || 0 });
    } catch (e) {
      if (e.name !== 'AbortError') { setProducts([]); setPageInfo({ pages: 0, total: 0 }); setProductsError(e.message || 'Could not load products. Please try again.'); }
    } finally { if (!signal?.aborted) setProductsLoading(false); }
  };
  const loadSeller = async () => { try { const data = await request('/seller/products'); setSellerProducts(data.items); } catch (e) { setNotice(e.message); } };
  const loadOrders = async (requestedPage = ordersPage) => {
    if (user?.role !== 'customer') { setCustomerOrders([]); setOrdersError('Sign in with a customer account to view orders.'); return; }
    setOrdersLoading(true); setOrdersError('');
    try {
      const data = await request(`/orders/my?page=${requestedPage}&limit=12`);
      setCustomerOrders(data.items || []); setOrdersPageInfo({ pages: data.pages || 0, total: data.total || 0 });
    } catch (error) {
      setOrdersError(error.message || 'Could not load your orders. Please try again.');
    } finally { setOrdersLoading(false); }
  };
  const loadSellerOrders = async (requestedPage = sellerOrdersPage, status = sellerOrderFilter) => {
    if (user?.role !== 'seller') { setSellerOrders([]); setSellerOrdersError('Sign in with a seller account to manage orders.'); return; }
    setSellerOrdersLoading(true); setSellerOrdersError('');
    try {
      const params = new URLSearchParams({ page: String(requestedPage), limit: '12' });
      if (status) params.set('status', status);
      const data = await request(`/seller/orders?${params}`);
      setSellerOrders(data.items || []); setSellerOrdersPageInfo({ pages: data.pages || 0, total: data.total || 0 });
    } catch (error) { setSellerOrdersError(error.message || 'Could not load seller orders. Please try again.'); }
    finally { setSellerOrdersLoading(false); }
  };
  const updateSellerOrderStatus = async (order, status) => {
    if (!order?._id || updatingOrderId) return;
    setUpdatingOrderId(order._id); setSellerOrdersError('');
    try {
      const result = await request(`/orders/${order._id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) });
      setSellerOrders(items => items.map(item => item._id === order._id ? { ...item, ...result.order, customerId: item.customerId } : item));
      setNotice(`Order updated to ${status}.`);
    } catch (error) { setSellerOrdersError(error.message || 'Could not update this order. Please try again.'); }
    finally { setUpdatingOrderId(''); }
  };
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => loadProducts(controller.signal), query ? 250 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, category, sort, minPrice, maxPrice, page]);
  useEffect(() => {
    if (mode !== 'detail' || !selectedProductId) return undefined;
    const controller = new AbortController(); setDetailLoading(true); setDetailError(''); setDetailProduct(null);
    request(`/products/${encodeURIComponent(selectedProductId)}`, { signal: controller.signal })
      .then(data => setDetailProduct(data.product))
      .catch(e => { if (e.name !== 'AbortError') setDetailError(e.message || 'Could not load this product.'); })
      .finally(() => { if (!controller.signal.aborted) setDetailLoading(false); });
    return () => controller.abort();
  }, [mode, selectedProductId, detailReload, token]);
  useEffect(() => {
    const stored = Object.fromEntries(Object.entries(cart).map(([id, item]) => [id, { qty: item.qty }]));
    try { localStorage.setItem(cartKey, JSON.stringify(stored)); } catch { setCartError('Your basket could not be saved in this browser.'); }
  }, [cart]);
  const refreshCartProducts = async (snapshot = cart) => {
    setCartRefreshing(true); setCartError('');
    try {
      const entries = await Promise.all(Object.entries(snapshot).map(async ([id, item]) => {
        try { const data = await request(`/products/${encodeURIComponent(id)}`); return [id, { ...item, product: data.product, unavailableMessage: '' }]; }
        catch (error) {
          if (error.status === 404) return [id, { ...item, product: null, unavailableMessage: 'This listing is no longer available.' }];
          throw error;
        }
      }));
      const fresh = Object.fromEntries(entries);
      setCart(fresh);
      return fresh;
    } catch (error) {
      setCartError(error.message || 'Could not refresh your basket. Please try again.');
      return null;
    } finally { setCartRefreshing(false); }
  };
  useEffect(() => { if (mode === 'cart' && Object.keys(cart).length) refreshCartProducts(cart); }, [mode]);
  useEffect(() => { if (mode === 'orders' && user?.role === 'customer') loadOrders(ordersPage); }, [mode, user, ordersPage]);
  useEffect(() => { if (mode === 'seller-orders' && user?.role === 'seller') loadSellerOrders(sellerOrdersPage, sellerOrderFilter); }, [mode, user, sellerOrdersPage, sellerOrderFilter]);
  useEffect(() => { if ((mode === 'seller-orders') && user?.role !== 'seller') { setMode('auth'); setAuthMode('login'); } }, [mode, user]);
  useEffect(() => { if (mode === 'admin' && user?.role !== 'admin') { setMode('auth'); setAuthMode('login'); } }, [mode, user]);
  useEffect(() => { if ((mode === 'orders' || mode === 'order-detail') && user?.role !== 'customer') { setMode('auth'); setAuthMode('login'); } }, [mode, user]);
  useEffect(() => { if (token) request('/auth/me').then(({ user }) => { setUser(user); if (user.role === 'admin') setMode('admin'); }).catch(() => { localStorage.removeItem(tokenKey); setToken(''); }); }, [token]);
  useEffect(() => { if (user?.role === 'seller' && mode === 'seller') loadSeller(); }, [user, mode]);
  useEffect(() => { if (!notice) return; const timeout = setTimeout(() => setNotice(''), 3800); return () => clearTimeout(timeout); }, [notice]);

  const visibleProducts = products;
  const cartCount = Object.values(cart).reduce((n, item) => n + item.qty, 0);
  const cartSubtotal = Object.values(cart).reduce((sum, item) => sum + (item.product ? Number(item.product.price) * item.qty : 0), 0);
  const cartIssues = Object.values(cart).flatMap(item => !item.product ? [item.unavailableMessage || 'A product in your basket is unavailable.'] : item.qty > item.product.stockQuantity ? [`Only ${item.product.stockQuantity} of ${item.product.name} remain. Reduce its quantity to continue.`] : []);
  const signOut = () => { setToken(''); setUser(null); setMode('browse'); setCustomerOrders([]); setSelectedOrder(null); setOrdersPage(1); localStorage.removeItem(tokenKey); setNotice('You are signed out.'); };
  const openProduct = (id) => { setSelectedProductId(id); setDetailProduct(null); setDetailError(''); setMode('detail'); };
  const submitAuth = async (event) => {
    event.preventDefault(); setBusy(true);
    const data = new FormData(event.currentTarget);
    try { const result = await request(`/auth/${authMode === 'register' ? 'register' : 'login'}`, { method: 'POST', body: JSON.stringify({ name: data.get('name'), email: data.get('email'), password: data.get('password'), role: data.get('role') }) }); localStorage.setItem(tokenKey, result.token); setToken(result.token); setUser(result.user); setMode(result.user.role === 'admin' ? 'admin' : result.user.role === 'seller' ? 'seller' : 'browse'); setNotice(`Welcome, ${result.user.name}!`); }
    catch (e) { setNotice(e.message); }
    finally { setBusy(false); }
  };
  const addToCart = (product) => setCart(prev => ({ ...prev, [product._id]: { product, qty: Math.min(product.stockQuantity, (prev[product._id]?.qty || 0) + 1), unavailableMessage: '' } }));
  const changeCartQuantity = (productId, delta) => setCart(prev => {
    const item = prev[productId];
    if (!item) return prev;
    const nextQuantity = item.qty + delta;
    if (nextQuantity < 1) { const next = { ...prev }; delete next[productId]; return next; }
    if (delta > 0 && item.product && nextQuantity > item.product.stockQuantity) return prev;
    return { ...prev, [productId]: { ...item, qty: nextQuantity } };
  });
  const removeFromCart = (productId) => setCart(prev => { const next = { ...prev }; delete next[productId]; return next; });
  const beginCheckout = () => {
    setCheckoutError('');
    if (user?.role !== 'customer') { setAuthMode('login'); setMode('auth'); setNotice('Sign in with a customer account to place an order.'); return; }
    setMode('checkout');
  };
  const submitCheckout = async (event) => {
    event.preventDefault();
    if (checkoutSubmitting.current) return;
    if (user?.role !== 'customer') { setCheckoutError('Sign in with a customer account to place an order.'); return; }
    checkoutSubmitting.current = true; setCheckoutBusy(true); setCheckoutError('');
    try {
      const freshCart = await refreshCartProducts(cart);
      if (!freshCart) { setCheckoutError('Could not check current prices and stock. Try again.'); return; }
      const issues = Object.values(freshCart).flatMap(item => !item.product ? [item.unavailableMessage || 'A product is no longer available.'] : item.qty > item.product.stockQuantity ? [`Only ${item.product.stockQuantity} of ${item.product.name} remain. Reduce its quantity to continue.`] : []);
      if (issues.length) { setCheckoutError(issues[0]); return; }
      const items = Object.entries(freshCart).map(([productId, item]) => ({ productId, quantity: item.qty }));
      if (!items.length) { setCheckoutError('Your basket is empty.'); return; }
      const deliveryAddress = checkoutAddress.trim();
      if (!deliveryAddress || deliveryAddress.length > 500) { setCheckoutError('Enter a delivery address of at most 500 characters.'); return; }
      const fingerprint = JSON.stringify({ items: items.slice().sort((a, b) => a.productId.localeCompare(b.productId)), deliveryAddress });
      if (!checkoutAttempt.current || checkoutAttempt.current.fingerprint !== fingerprint) {
        const key = globalThis.crypto?.randomUUID?.() || `freshlink-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        checkoutAttempt.current = { fingerprint, key };
      }
      const result = await request('/orders', { method: 'POST', headers: { 'Idempotency-Key': checkoutAttempt.current.key }, body: JSON.stringify({ items, deliveryAddress }) });
      setOrderConfirmation(result); setCart({}); setCheckoutAddress(''); checkoutAttempt.current = null; setMode('confirmation');
    } catch (error) {
      setCheckoutError(error.message || 'Your order could not be placed. Please try again.');
    } finally { checkoutSubmitting.current = false; setCheckoutBusy(false); }
  };
  const saveProduct = async (event) => {
    event.preventDefault(); setBusy(true);
    const payload = { ...form, price: Number(form.price), stockQuantity: Number(form.stockQuantity) };
    try { await request(editing ? `/products/${editing}` : '/products', { method: editing ? 'PATCH' : 'POST', body: JSON.stringify(payload) }); setProductModal(false); setEditing(null); setForm({ name: '', description: '', category: 'fruits', price: '', unit: 'per kg', stockQuantity: '', imageUrl: '' }); await loadSeller(); await loadProducts(); setNotice('Listing saved.'); }
    catch (e) { setNotice(e.message); }
    finally { setBusy(false); }
  };
  const openEdit = (product) => { setEditing(product._id); setForm({ name: product.name, description: product.description, category: product.category, price: product.price, unit: product.unit, stockQuantity: product.stockQuantity, imageUrl: product.imageUrl || '' }); setProductModal(true); };
  const deactivate = async (id) => { try { await request(`/products/${id}`, { method: 'DELETE' }); await loadSeller(); await loadProducts(); setNotice('Listing deactivated.'); } catch (e) { setNotice(e.message); } };

  return <div className="app-shell">
    <header className="topbar"><a className="brand" href="#home" onClick={() => setMode('browse')}><span className="brand-mark"><Sprout size={22}/></span><span>freshlink<span className="brand-ai">.ai</span></span></a>
      <nav className={showMobileNav ? 'nav-links open' : 'nav-links'}><a href="#market" onClick={() => { setMode('browse'); setShowMobileNav(false); }}>Marketplace</a><a href="#how" onClick={() => setShowMobileNav(false)}>How it works</a>{user?.role === 'customer' && <button className="nav-orders" onClick={() => { setOrdersLoading(true); setOrdersPage(1); setMode('orders'); setShowMobileNav(false); }}>My orders</button>}{user?.role === 'admin' ? <button className="nav-orders" onClick={() => { setMode('admin'); setShowMobileNav(false); }}>Admin dashboard</button> : <button className="nav-sell" onClick={() => { if (user?.role === 'seller') setMode('seller'); else if (!user) { setMode('auth'); setAuthMode('register'); } setShowMobileNav(false); }}>Sell with us <ArrowUpRight size={15}/></button>}</nav>
      <div className="nav-actions"><button className="icon-button cart-trigger" aria-label={`Cart, ${cartCount} items`} onClick={() => setMode(mode === 'cart' ? 'browse' : 'cart')}><ShoppingBasket size={19}/>{cartCount > 0 && <span className="cart-count">{cartCount}</span>}</button>{user ? <button className="account-pill" onClick={() => user.role === 'seller' ? setMode(mode === 'seller' ? 'browse' : 'seller') : user.role === 'admin' ? setMode(mode === 'admin' ? 'browse' : 'admin') : signOut()}><CircleUserRound size={17}/><span>{user.name.split(' ')[0]}</span>{user.role === 'seller' || user.role === 'admin' ? <ChevronDown size={14}/> : <LogOut size={14}/>}</button> : <button className="sign-in" onClick={() => { setMode('auth'); setAuthMode('login'); }}>Sign in <ArrowRight size={15}/></button>}<button className="icon-button mobile-menu" onClick={() => setShowMobileNav(!showMobileNav)} aria-label="Toggle menu">{showMobileNav ? <X size={20}/> : <Menu size={20}/>}</button></div>
    </header>

    {mode === 'browse' && <><main id="home"><section className="hero"><div className="hero-copy"><span className="eyebrow"><span className="live-dot"/> FROM LOCAL FARMS TO YOUR TABLE</span><h1>Good food has<br/>a <em>closer</em> beginning.</h1><p>Discover the seasonâ€™s best, straight from the people who grow it. Fresh picks, fair prices, a better way to shop local.</p><a className="primary-button" href="#market">Explore the market <ArrowRight size={17}/></a><div className="hero-proof"><div className="avatar-stack"><span>F</span><span>R</span><span>A</span></div><span>Grown nearby. Shared with care.</span></div></div><div className="hero-art"><div className="sun-disc"/><div className="art-label"><span className="label-icon"><Leaf size={14}/></span><span><b>Picked with purpose</b><small>Good things, grown close</small></span></div><div className="art-note">A little closer<br/>to the source <span>âœ³</span></div><div className="art-orbit orbit-one"/><div className="art-orbit orbit-two"/><div className="art-fruit fruit-orange"/><div className="art-fruit fruit-green"/><div className="art-fruit fruit-yellow"/><div className="art-leaf leaf-one"/><div className="art-leaf leaf-two"/><div className="art-leaf leaf-three"/><div className="art-spark">âœ³</div></div></section>
      <section className="benefit-strip"><div><span className="benefit-icon green"><Sprout size={18}/></span><span><b>Grown close</b><small>Local farms, real people</small></span></div><div><span className="benefit-icon yellow"><ShoppingBasket size={18}/></span><span><b>Picked fresh</b><small>Seasonal and full of life</small></span></div><div><span className="benefit-icon pink"><Check size={18}/></span><span><b>Priced fairly</b><small>Good for growers and you</small></span></div><div className="benefit-aside">A shorter journey. A fresher table.</div></section>
      <section id="market" className="market-section">
        <div className="section-heading"><div><span className="eyebrow muted">THE MARKET</span><h2>Fresh finds, <em>right now.</em></h2><p>Good things in season, from the growers who know them best.</p></div><a className="text-link" href="#market">See what’s in season <ArrowUpRight size={16}/></a></div>
        <div className="market-controls">
          <div className="category-tabs" role="group" aria-label="Filter by category">
            <button className={category === 'all' ? 'active' : ''} onClick={() => { setCategory('all'); setPage(1); }}>Everything</button>
            <button className={category === 'fruits' ? 'active' : ''} onClick={() => { setCategory('fruits'); setPage(1); }}>Fruit</button>
            <button className={category === 'vegetables' ? 'active' : ''} onClick={() => { setCategory('vegetables'); setPage(1); }}>Vegetables</button>
            <button className={category === 'other' ? 'active' : ''} onClick={() => { setCategory('other'); setPage(1); }}>Other</button>
          </div>
          <div className="control-right">
            <label className="search-box"><Search size={16}/><input value={query} maxLength="80" onChange={e => { setQuery(e.target.value); setPage(1); }} placeholder="Find something fresh" aria-label="Search products"/></label>
            <div className="price-filter">
              <label>Min price<input type="number" min="0" step="0.01" value={minPrice} onChange={e => { setMinPrice(e.target.value); setPage(1); }} aria-label="Minimum price" placeholder="Any"/></label>
              <label>Max price<input type="number" min="0" step="0.01" value={maxPrice} onChange={e => { setMaxPrice(e.target.value); setPage(1); }} aria-label="Maximum price" placeholder="Any"/></label>
            </div>
            <label className="sort-box"><SlidersHorizontal size={15}/><select value={sort} onChange={e => { setSort(e.target.value); setPage(1); }} aria-label="Sort products"><option value="newest">Recently added</option><option value="price-asc">Price: low to high</option><option value="price-desc">Price: high to low</option></select></label>
          </div>
        </div>
        {productsLoading ? <div className="loading-state" role="status">Loading fresh finds…</div> : productsError ? <div className="error-state" role="alert"><span>{productsError}</span><button className="outline-button" onClick={() => loadProducts()}>Try again</button></div> : visibleProducts.length ? <div className="product-grid">{visibleProducts.map((p, i) => <article className="product-card" key={p._id}>
          <div className={`product-image product-image-${i % 4}`}>{p.imageUrl ? <img className="custom-product-image" src={p.imageUrl} alt={p.name} loading="lazy"/> : <><div className="image-orb orb-a"/><div className="image-orb orb-b"/><div className={`produce-shape shape-${i % 4}`}>●</div></>}<span className="fresh-badge"><span/> In season</span><button className="quick-add" disabled={!p.stockQuantity} onClick={() => addToCart(p)} aria-label={p.stockQuantity ? `Add ${p.name} to cart` : `${p.name} is out of stock`}>{p.stockQuantity ? <ArrowUpRight size={18}/> : <X size={17}/>}</button></div>
          <div className="product-info"><div className="product-title-row"><h3>{p.name}</h3><span className={p.stockQuantity ? 'stock-tag' : 'stock-tag out-of-stock'}>{p.stockQuantity ? `${p.stockQuantity} available` : 'Out of stock'}</span></div><p>{p.description || 'Fresh from a local grower.'}</p><div className="product-meta"><span className="seller-name"><span className="seller-dot">✳</span>{p.sellerId?.name || 'Local grower'}</span><span className="price">{money(p.price)} <small>{p.unit}</small></span></div><button className="product-detail-link" onClick={() => openProduct(p._id)}>View details <ArrowRight size={14}/></button></div>
        </article>)}</div> : <div className="empty-state" role="status">No products match these filters. Try a different search or price range.</div>}
        {!productsLoading && !productsError && pageInfo.total > 0 && <nav className="pagination-controls" aria-label="Product pages"><span>Showing {Math.min(pageInfo.total, (page - 1) * 12 + 1)}–{Math.min(pageInfo.total, page * 12)} of {pageInfo.total} products</span><div><button className="outline-button" disabled={page <= 1} onClick={() => setPage(value => Math.max(1, value - 1))}>Previous</button><span>Page {page} of {pageInfo.pages}</span><button className="outline-button" disabled={page >= pageInfo.pages} onClick={() => setPage(value => Math.min(pageInfo.pages, value + 1))}>Next</button></div></nav>}
        <div className="market-footer"><span>{productsLoading ? 'Loading marketplace…' : `Showing ${visibleProducts.length} on this page of ${pageInfo.total} fresh finds`}</span><button className="outline-button" onClick={() => loadProducts()} disabled={productsLoading}>Refresh market <ArrowDown size={15}/></button></div>
      </section>
      <section id="how" className="closing-banner"><div className="closing-spark">âœ³</div><span className="eyebrow">FRESHNESS, WITH A HUMAN TOUCH</span><h2>Better food journeys<br/>start <em>close to home.</em></h2><button className="light-button" onClick={() => { setMode('auth'); setAuthMode('register'); }}>Join the community <ArrowRight size={16}/></button><div className="banner-leaf">âœ³</div></section></main><footer><a className="brand footer-brand" href="#home"><span className="brand-mark"><Sprout size={19}/></span><span>freshlink<span className="brand-ai">.ai</span></span></a><span>Good things grow when we connect.</span><span>Â© 2025 FreshLink AI</span></footer></>}

    {mode === 'detail' && <main className="product-detail-page">
      <button className="back-link" onClick={() => setMode('browse')}>Back to the marketplace</button>
      {detailLoading && <div className="loading-state" role="status">Loading product details…</div>}
      {!detailLoading && detailError && <div className="error-state" role="alert"><span>{detailError}</span><div><button className="outline-button" onClick={() => setDetailReload(value => value + 1)}>Try again</button><button className="outline-button" onClick={() => setMode('browse')}>Back to products</button></div></div>}
      {!detailLoading && !detailError && detailProduct && <section className="product-detail-card">
        <div className="product-detail-image">{detailProduct.imageUrl ? <img src={detailProduct.imageUrl} alt={detailProduct.name}/> : <div className="detail-image-art"><span>●</span><i/></div>}</div>
        <div className="product-detail-content"><span className="eyebrow muted">{detailProduct.category}</span><h1>{detailProduct.name}</h1><p>{detailProduct.description || 'Fresh from a local grower.'}</p><div className="detail-price">{money(detailProduct.price)} <small>{detailProduct.unit}</small></div>
          <dl className="product-detail-facts"><div><dt>Seller</dt><dd>{detailProduct.sellerId?.name || 'Local grower'}</dd></div><div><dt>Available stock</dt><dd>{detailProduct.stockQuantity > 0 ? `${detailProduct.stockQuantity} available` : 'Out of stock'}</dd></div><div><dt>Harvest date</dt><dd>{formatDate(detailProduct.harvestDate)}</dd></div><div><dt>Best before / expected selling date</dt><dd>{formatDate(detailProduct.bestBeforeDate)}</dd></div></dl>
          <button className="primary-button" disabled={!detailProduct.stockQuantity} onClick={() => addToCart(detailProduct)}>{detailProduct.stockQuantity ? 'Add to basket' : 'Currently unavailable'} <ShoppingBasket size={16}/></button>
        </div>
      </section>}
    </main>}
    {mode === 'auth' && <main className="form-page"><div className="form-card"><span className="eyebrow muted">WELCOME TO FRESHLINK</span><h1>{authMode === 'login' ? 'Good to see you.' : 'Come grow with us.'}</h1><p>{authMode === 'login' ? 'Sign in to continue to your local market.' : 'Create an account to shop local or share what you grow.'}</p><form onSubmit={submitAuth}>{authMode === 'register' && <label>Your name<input name="name" required maxLength="100" autoComplete="name" placeholder="e.g. Asha Kumar"/></label>}<label>Email address<input name="email" type="email" required autoComplete="email" placeholder="you@example.com"/></label><label>Password<input name="password" type="password" minLength="8" required autoComplete={authMode === 'login' ? 'current-password' : 'new-password'} placeholder="At least 8 characters"/></label>{authMode === 'register' && <label>I want to<select name="role"><option value="customer">Shop for fresh produce</option><option value="seller">Sell my produce</option></select></label>}<button className="primary-button form-submit" disabled={busy}>{busy ? 'Please waitâ€¦' : authMode === 'login' ? 'Sign in' : 'Create account'} <ArrowRight size={16}/></button></form><button className="form-switch" onClick={() => setAuthMode(authMode === 'login' ? 'register' : 'login')}>{authMode === 'login' ? 'New to FreshLink? Create an account' : 'Already have an account? Sign in'}</button><button className="back-link" onClick={() => setMode('browse')}>â† Back to the market</button></div><div className="form-illustration"><Sprout size={66}/><h2>Freshness has<br/>a <em>homegrown</em> feel.</h2><p>A thoughtful little marketplace for the people who grow our food and the people who love it.</p></div></main>}

    {mode === 'admin' && user?.role === 'admin' && <AdminDashboard request={request} user={user} onBack={() => setMode('browse')} onSignOut={signOut}/>}

    {mode === 'seller' && <main className="seller-page"><div className="seller-heading"><div><span className="eyebrow muted">YOUR GROWER SPACE</span><h1>Good morning, {user?.name?.split(' ')[0] || 'grower'}.</h1><p>Keep your listings fresh and your little corner of the market thriving.</p></div><div className="seller-heading-actions"><button className="outline-button" onClick={() => { setSellerOrdersLoading(true); setSellerOrdersPage(1); setMode('seller-orders'); }}>Manage orders <ArrowRight size={15}/></button>{user?.sellerApprovalStatus === 'approved' && <button className="primary-button" onClick={() => { setEditing(null); setForm({ name: '', description: '', category: 'fruits', price: '', unit: 'per kg', stockQuantity: '', imageUrl: '' }); setProductModal(true); }}>Add a listing <ArrowRight size={16}/></button>}</div></div>{user?.sellerApprovalStatus !== 'approved' && <div className="error-state" role="status">Your seller application is {user?.sellerApprovalStatus || 'pending'}. Product listing tools become available after approval.</div>}<div className="seller-stats"><div><span>ACTIVE LISTINGS</span><b>{sellerProducts.filter(p => p.isActive).length}</b><small>Ready for the market</small></div><div><span>LOW STOCK</span><b>{sellerProducts.filter(p => p.isActive && p.stockQuantity < 5).length}</b><small>Fewer than 5 units</small></div><div><span>PRODUCTS LISTED</span><b>{sellerProducts.length}</b><small>Across all categories</small></div></div><div className="seller-list-head"><div><h2>Your listings</h2><p>Update product details, prices and available stock.</p></div><button className="outline-button" onClick={loadSeller}>Refresh <ArrowDown size={14}/></button></div>{sellerProducts.length ? <div className="seller-list">{sellerProducts.map(p => <div className={`seller-row ${!p.isActive ? 'inactive' : ''}`} key={p._id}><span className="seller-product-mark"><Leaf size={18}/></span><div className="seller-product-name"><b>{p.name}</b><span>{p.category} Â· {p.unit}</span></div><div className="seller-row-price"><b>{money(p.price)}</b><span>{p.stockQuantity} in stock</span></div><span className={p.isActive ? 'status-active' : 'status-inactive'}>{p.isActive ? 'Active' : 'Inactive'}</span><div className="seller-row-actions"><button onClick={() => openEdit(p)}>Edit</button>{p.isActive && <button onClick={() => deactivate(p._id)}>Deactivate</button>}</div></div>)}</div> : <div className="empty-state">Your listings will appear here. Add your first fresh find to get started.</div>}</main>}

    {mode === 'seller-orders' && user?.role === 'seller' && <main className="orders-page seller-orders-page">
      <button className="back-link" onClick={() => setMode('seller')}>← Back to grower space</button>
      <div className="orders-heading"><div><span className="eyebrow muted">YOUR SELLER WORKSPACE</span><h1>Incoming orders</h1><p>Review and update orders for your listings.</p></div><button className="outline-button" onClick={() => loadSellerOrders(sellerOrdersPage)} disabled={sellerOrdersLoading}><ArrowDown size={15}/> {sellerOrdersLoading ? 'Refreshing…' : 'Refresh orders'}</button></div>
      <div className="seller-order-toolbar"><label>Filter by status<select value={sellerOrderFilter} onChange={event => { setSellerOrdersLoading(true); setSellerOrdersPage(1); setSellerOrderFilter(event.target.value); }}><option value="">All statuses</option>{['Pending', 'Confirmed', 'Packed', 'Out for Delivery', 'Delivered', 'Cancelled'].map(status => <option key={status} value={status}>{status}</option>)}</select></label><span>{sellerOrdersPageInfo.total} {sellerOrdersPageInfo.total === 1 ? 'order' : 'orders'}</span></div>
      {sellerOrdersLoading && <div className="loading-state" role="status">Loading incoming orders…</div>}
      {!sellerOrdersLoading && sellerOrdersError && <div className="error-state" role="alert"><span>{sellerOrdersError}</span><button className="outline-button" onClick={() => loadSellerOrders(sellerOrdersPage)}>Try again</button></div>}
      {!sellerOrdersLoading && !sellerOrdersError && sellerOrders.length === 0 && <div className="empty-state" role="status">No orders match this filter. New orders for your listings will appear here.</div>}
      {!sellerOrdersLoading && !sellerOrdersError && sellerOrders.length > 0 && <>
        <div className="customer-order-list">{sellerOrders.map(order => <article className="customer-order-card" key={order._id}>
          <div className="customer-order-card-head"><div><span className="order-id-label">Order ID</span><b className="order-id">{order._id}</b></div><span className={`order-status status-${orderStatusClass(order.status)}`}>{order.status}</span></div>
          <div className="customer-order-meta"><span><small>Order date</small><b>{formatDateTime(order.createdAt)}</b></span><span><small>Customer</small><b>{order.customerId?.name || 'Customer'}</b></span></div>
          <ul className="customer-order-items">{order.items?.map((item, index) => <li key={`${item.productId}-${index}`}><span>{item.productNameSnapshot} × {item.quantity}</span><b>{moneyExact(item.lineTotal)}</b></li>)}</ul>
          <div className="customer-order-card-foot seller-order-card-foot"><span>Order total</span><b>{moneyExact(order.totalAmount)}</b><div className="seller-order-actions">{(sellerOrderTransitions[order.status] || []).map(status => <button className={status === 'Cancelled' ? 'outline-button cancel-order-button' : 'primary-button'} key={status} disabled={updatingOrderId === order._id || !!updatingOrderId} onClick={() => updateSellerOrderStatus(order, status)}>{updatingOrderId === order._id ? 'Updating…' : status}</button>)}</div></div>
        </article>)}</div>
        {sellerOrdersPageInfo.pages > 1 && <nav className="pagination-controls orders-pagination" aria-label="Seller order pages"><span>Showing page {sellerOrdersPage} of {sellerOrdersPageInfo.pages} · {sellerOrdersPageInfo.total} orders</span><div><button className="outline-button" disabled={sellerOrdersLoading || sellerOrdersPage <= 1} onClick={() => { setSellerOrdersLoading(true); setSellerOrdersPage(value => Math.max(1, value - 1)); }}>Previous</button><button className="outline-button" disabled={sellerOrdersLoading || sellerOrdersPage >= sellerOrdersPageInfo.pages} onClick={() => { setSellerOrdersLoading(true); setSellerOrdersPage(value => Math.min(sellerOrdersPageInfo.pages, value + 1)); }}>Next</button></div></nav>}
      </>}
    </main>}

    {mode === 'cart' && <main className="cart-page">
      <button className="back-link" onClick={() => setMode('browse')}>← Continue shopping</button><span className="eyebrow muted">YOUR BASKET</span><h1>A little goodness.</h1>
      {cartRefreshing && <div className="loading-state" role="status">Checking current prices and stock…</div>}
      {cartError && <div className="error-state" role="alert"><span>{cartError}</span><button className="outline-button" onClick={() => refreshCartProducts()}>Try again</button></div>}
      {!cartCount && !cartRefreshing ? <div className="empty-state">Your basket is waiting for something fresh.</div> : cartCount > 0 && <>
        <div className="cart-list">{Object.entries(cart).map(([id, { product: p, qty, unavailableMessage }]) => <div className={`cart-line ${!p ? 'cart-line-unavailable' : ''}`} key={id}>
          <span className="seller-product-mark"><Leaf size={18}/></span><div className="cart-product-copy"><b>{p?.name || 'Unavailable product'}</b><small>{p ? `${moneyExact(p.price)} ${p.unit}` : unavailableMessage || 'Listing details are unavailable.'}</small>{p && <small>{p.stockQuantity} available</small>}</div>
          <div className="qty-control"><button aria-label={`Decrease ${p?.name || 'product'} quantity`} disabled={cartRefreshing} onClick={() => changeCartQuantity(id, -1)}>−</button><span>{qty}</span><button aria-label={`Increase ${p?.name || 'product'} quantity`} disabled={cartRefreshing || !p || qty >= p.stockQuantity} onClick={() => p && addToCart(p)}>+</button></div>
          <b className="cart-line-subtotal">{p ? moneyExact(p.price * qty) : '—'}</b><button className="remove-item" disabled={cartRefreshing} onClick={() => removeFromCart(id)}>Remove</button>
        </div>)}</div>
        {cartIssues.length > 0 && !cartRefreshing && <div className="error-state" role="alert">{cartIssues[0]}</div>}
        <div className="cart-total"><span>Estimated subtotal <small>Final prices and stock are checked by the server at checkout.</small></span><b>{moneyExact(cartSubtotal)}</b></div>
        <button className="primary-button cart-checkout-button" onClick={beginCheckout} disabled={cartRefreshing || !!cartError || !!cartIssues.length}>{user?.role === 'customer' ? 'Continue to demo checkout' : 'Sign in as a customer to checkout'} <ArrowRight size={16}/></button>
      </>}
    </main>}

    {mode === 'checkout' && <main className="cart-page checkout-page">
      <button className="back-link" onClick={() => setMode('cart')}>← Back to basket</button><span className="eyebrow muted">SAFE DEMO CHECKOUT</span><h1>Almost at your table.</h1>
      {cartRefreshing && <div className="loading-state" role="status">Checking current prices and stock…</div>}
      {checkoutError && <div className="error-state" role="alert">{checkoutError}</div>}
      {!cartCount ? <div className="empty-state">Your basket is empty. Add a fresh find before checking out.</div> : <>
        <div className="checkout-payment-note"><Check size={18}/><span><b>Demo Cash on Delivery</b><small>No online payment or card details are collected.</small></span></div>
        <div className="checkout-summary"><h2>Order summary</h2>{Object.entries(cart).map(([id, { product: p, qty }]) => <div className="checkout-summary-row" key={id}><span>{p?.name || 'Unavailable product'} × {qty}</span><b>{p ? moneyExact(p.price * qty) : '—'}</b></div>)}<div className="checkout-summary-total"><span>Estimated subtotal</span><b>{moneyExact(cartSubtotal)}</b></div><p>Prices and the final total are calculated again by FreshLink when the order is placed.</p></div>
        <form className="checkout-form" onSubmit={submitCheckout}>
          <label>Delivery address<textarea value={checkoutAddress} onChange={event => setCheckoutAddress(event.target.value)} maxLength="500" required rows="3" placeholder="Enter the address for this demo order" /></label>
          <button className="primary-button form-submit" disabled={checkoutBusy || cartRefreshing || !!cartIssues.length || !cartCount}>{checkoutBusy ? 'Placing your order…' : 'Place demo order · Cash on Delivery'} <ArrowRight size={16}/></button>
          {cartIssues.length > 0 && <small className="checkout-stock-note">{cartIssues[0]}</small>}
        </form>
      </>}
    </main>}

    {mode === 'confirmation' && orderConfirmation && <main className="cart-page order-confirmation-page">
      <div className="confirmation-mark"><Check size={28}/></div><span className="eyebrow muted">ORDER RECEIVED</span><h1>Thank you. It’s on its way.</h1>
      <p>Your demo Cash on Delivery order was placed successfully. Payment details were not collected.</p>
      <div className="confirmation-summary"><span>{orderConfirmation.orders?.length || 0} seller {orderConfirmation.orders?.length === 1 ? 'order' : 'orders'} in this checkout</span><b>{moneyExact(orderConfirmation.totalAmount)}</b><small>Status: Pending</small></div>
      <button className="primary-button" onClick={() => { setOrderConfirmation(null); setOrdersLoading(true); setOrdersPage(1); setMode('orders'); }}>View my orders <ArrowRight size={16}/></button>
    </main>}

    {mode === 'orders' && <main className="orders-page">
      <div className="orders-heading"><div><span className="eyebrow muted">YOUR FRESHLINK PURCHASES</span><h1>Order history</h1><p>Track orders placed from your customer account.</p></div><button className="outline-button" onClick={() => loadOrders(ordersPage)} disabled={ordersLoading}><ArrowDown size={15}/> {ordersLoading ? 'Refreshing…' : 'Refresh orders'}</button></div>
      {ordersLoading && <div className="loading-state" role="status">Loading your orders…</div>}
      {!ordersLoading && ordersError && <div className="error-state" role="alert"><span>{ordersError}</span><button className="outline-button" onClick={() => loadOrders(ordersPage)}>Try again</button></div>}
      {!ordersLoading && !ordersError && customerOrders.length === 0 && <div className="empty-state" role="status">You have no orders yet. Your completed checkouts will appear here.</div>}
      {!ordersLoading && !ordersError && customerOrders.length > 0 && <>
        <div className="customer-order-list">{customerOrders.map(order => <article className="customer-order-card" key={order._id}>
          <div className="customer-order-card-head"><div><span className="order-id-label">Order ID</span><b className="order-id">{order._id}</b></div><span className={`order-status status-${orderStatusClass(order.status)}`}>{orderStatusLabels[order.status] || 'Status unavailable'}</span></div>
          <div className="customer-order-meta"><span><small>Order date</small><b>{formatDateTime(order.createdAt)}</b></span><span><small>Seller</small><b>{order.sellerId?.name || 'Local seller'}</b></span></div>
          <ul className="customer-order-items">{order.items?.map((item, index) => <li key={`${item.productId}-${index}`}><span>{item.productNameSnapshot} × {item.quantity}</span><b>{moneyExact(item.lineTotal)}</b></li>)}</ul>
          <div className="customer-order-card-foot"><span>Total amount</span><b>{moneyExact(order.totalAmount)}</b><button className="order-detail-button" onClick={() => { setSelectedOrder(order); setMode('order-detail'); }}>View details <ArrowRight size={14}/></button></div>
        </article>)}</div>
        {ordersPageInfo.pages > 1 && <nav className="pagination-controls orders-pagination" aria-label="Order history pages"><span>Showing page {ordersPage} of {ordersPageInfo.pages} · {ordersPageInfo.total} orders</span><div><button className="outline-button" disabled={ordersLoading || ordersPage <= 1} onClick={() => { setOrdersLoading(true); setOrdersPage(value => Math.max(1, value - 1)); }}>Previous</button><button className="outline-button" disabled={ordersLoading || ordersPage >= ordersPageInfo.pages} onClick={() => { setOrdersLoading(true); setOrdersPage(value => Math.min(ordersPageInfo.pages, value + 1)); }}>Next</button></div></nav>}
      </>}
    </main>}

    {mode === 'order-detail' && selectedOrder && user?.role === 'customer' && <main className="orders-page order-detail-page">
      <button className="back-link" onClick={() => setMode('orders')}>← Back to order history</button>
      <div className="order-detail-heading"><div><span className="eyebrow muted">ORDER DETAILS</span><h1>Order details</h1><span className="order-id-label">Order ID</span><b className="order-id">{selectedOrder._id}</b></div><span className={`order-status status-${orderStatusClass(selectedOrder.status)}`}>{orderStatusLabels[selectedOrder.status] || 'Status unavailable'}</span></div>
      <div className="order-detail-meta"><div><small>Order date</small><b>{formatDateTime(selectedOrder.createdAt)}</b></div><div><small>Seller</small><b>{selectedOrder.sellerId?.name || 'Local seller'}</b></div></div>
      <section className="order-detail-items"><h2>Products</h2>{selectedOrder.items?.map((item, index) => <div className="order-detail-item" key={`${item.productId}-${index}`}><div><b>{item.productNameSnapshot}</b><small>Quantity {item.quantity} · {moneyExact(item.unitPriceSnapshot)} each</small></div><b>{moneyExact(item.lineTotal)}</b></div>)}<div className="order-detail-total"><span>Total amount</span><b>{moneyExact(selectedOrder.totalAmount)}</b></div></section>
    </main>}

    {productModal && <div className="modal-backdrop" onMouseDown={e => e.target === e.currentTarget && setProductModal(false)}><div className="modal-card"><button className="modal-close" onClick={() => setProductModal(false)} aria-label="Close"><X size={19}/></button><span className="eyebrow muted">YOUR MARKET LISTING</span><h2>{editing ? 'Freshen it up.' : 'Add something fresh.'}</h2><form onSubmit={saveProduct}><div className="form-grid"><label>Product name<input value={form.name} required maxLength="120" onChange={e => setForm({ ...form, name: e.target.value })}/></label><label>Category<select value={form.category} onChange={e => setForm({ ...form, category: e.target.value })}><option value="fruits">Fruit</option><option value="vegetables">Vegetables</option><option value="other">Other fresh products</option></select></label><label>Price (â‚¹)<input type="number" min="0" step="0.01" required value={form.price} onChange={e => setForm({ ...form, price: e.target.value })}/></label><label>Unit<input value={form.unit} required maxLength="30" placeholder="per kg" onChange={e => setForm({ ...form, unit: e.target.value })}/></label><label>Available quantity<input type="number" min="0" step="1" required value={form.stockQuantity} onChange={e => setForm({ ...form, stockQuantity: e.target.value })}/></label><label>Image URL (optional)<input type="url" value={form.imageUrl} placeholder="https://â€¦" onChange={e => setForm({ ...form, imageUrl: e.target.value })}/></label></div><label>Description<textarea rows="3" maxLength="2000" value={form.description} onChange={e => setForm({ ...form, description: e.target.value })}/></label><button className="primary-button form-submit" disabled={busy}>{busy ? 'Savingâ€¦' : editing ? 'Save changes' : 'Publish listing'} <ArrowRight size={16}/></button></form></div></div>}
    {notice && <div className="toast" role="status"><Check size={16}/>{notice}<button onClick={() => setNotice('')} aria-label="Dismiss"><X size={15}/></button></div>}
  </div>;
}

export default App;

