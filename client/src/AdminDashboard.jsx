import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, Check, RefreshCw, ShieldAlert, Users, Store, Package, ClipboardList } from 'lucide-react';

const tabs = [
  ['overview', 'Overview', ShieldAlert], ['users', 'Customers', Users], ['sellers', 'Sellers', Store],
  ['products', 'Products', Package], ['orders', 'Orders', ClipboardList]
];
const statuses = ['Pending', 'Confirmed', 'Packed', 'Out for Delivery', 'Delivered', 'Cancelled'];
const money = value => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(Number(value) || 0);
const date = value => value ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(value)) : '—';

export default function AdminDashboard({ request, user, onBack, onSignOut }) {
  const requestRef = useRef(request);
  requestRef.current = request;
  const [tab, setTab] = useState('overview');
  const [summary, setSummary] = useState(null);
  const [items, setItems] = useState([]);
  const [pageInfo, setPageInfo] = useState({ page: 1, pages: 0, total: 0 });
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [actionId, setActionId] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      if (tab === 'overview') setSummary(await requestRef.current('/admin/overview'));
      else {
        const params = new URLSearchParams({ page: String(page), limit: '20' });
        if (tab === 'users') { params.set('role', 'customer'); if (search) params.set('q', search); if (filter) params.set('suspended', filter); }
        if (tab === 'sellers') { params.set('role', 'seller'); if (search) params.set('q', search); if (filter) params.set('suspended', filter); }
        if (tab === 'products') { if (search) params.set('q', search); if (filter) params.set('active', filter); }
        if (tab === 'orders' && filter) params.set('status', filter);
        const endpoint = tab === 'sellers' ? 'users' : tab;
        const result = await requestRef.current(`/admin/${endpoint}?${params}`);
        setItems(result.items || []); setPageInfo({ page: result.page, pages: result.pages, total: result.total });
      }
    } catch (e) { setError(e.message || 'Could not load admin data.'); }
    finally { setLoading(false); }
  }, [filter, page, search, tab]);

  useEffect(() => { load(); }, [load]);
  const perform = async (path, body, confirmText) => {
    if (!window.confirm(confirmText)) return;
    setActionId(path);
    try { await requestRef.current(path, { method: 'PATCH', body: JSON.stringify(body) }); await load(); }
    catch (e) { setError(e.message || 'The action could not be completed.'); }
    finally { setActionId(''); }
  };
  const searchSubmit = event => { event.preventDefault(); setPage(1); setSearch(query.trim()); };
  const changeTab = value => { setTab(value); setPage(1); setFilter(''); setSearch(''); setQuery(''); setItems([]); };

  return <main className="admin-shell">
    <aside className="admin-sidebar">
      <div className="admin-side-heading"><span className="eyebrow muted">FRESHLINK</span><h1>Admin</h1><p>Marketplace operations</p></div>
      <nav aria-label="Admin dashboard sections">{tabs.map(([id, label, Icon]) => <button key={id} className={tab === id ? 'active' : ''} onClick={() => changeTab(id)}><Icon size={17}/>{label}</button>)}</nav>
      <div className="admin-sidebar-footer"><button className="admin-back" onClick={onBack}><ArrowLeft size={16}/> Back to marketplace</button><button className="admin-back" onClick={onSignOut}>Sign out</button></div>
    </aside>
    <section className="admin-content">
      <header className="admin-heading"><div><span className="eyebrow muted">SIGNED IN AS ADMINISTRATOR</span><h2>{tabs.find(([id]) => id === tab)?.[1]}</h2><p>Welcome, {user.name}. Review marketplace activity and account status.</p></div><button className="outline-button" onClick={load} disabled={loading}><RefreshCw size={15}/> Refresh</button></header>
      {error && <div className="error-state" role="alert"><span>{error}</span><button className="outline-button" onClick={load}>Try again</button></div>}
      {loading && <div className="loading-state" role="status">Loading admin data…</div>}
      {!loading && !error && tab === 'overview' && summary && <div className="admin-summary-grid">{[['Customers', summary.customers, Users], ['Sellers', summary.sellers, Store], ['Active products', summary.activeProducts, Package], ['Total orders', summary.totalOrders, ClipboardList], ['Pending orders', summary.pendingOrders, ArrowDown]].map(([label, value, Icon]) => <article className="admin-summary-card" key={label}><span><Icon size={18}/>{label}</span><b>{value}</b><small>Current marketplace total</small></article>)}</div>}
      {!loading && !error && tab !== 'overview' && <>
        <div className="admin-toolbar">
          {(tab === 'users' || tab === 'sellers' || tab === 'products') && <form onSubmit={searchSubmit} className="admin-search"><label htmlFor="admin-search">Search {tab}</label><input id="admin-search" value={query} maxLength={80} onChange={event => setQuery(event.target.value)} placeholder="Name or product"/><button className="outline-button">Search</button></form>}
          {(tab === 'users' || tab === 'sellers') && <label>Account status<select value={filter} onChange={event => { setPage(1); setFilter(event.target.value); }}><option value="">All accounts</option><option value="false">Active</option><option value="true">Suspended</option></select></label>}
          {tab === 'products' && <label>Listing status<select value={filter} onChange={event => { setPage(1); setFilter(event.target.value); }}><option value="">All listings</option><option value="true">Active</option><option value="false">Inactive</option></select></label>}
          {tab === 'orders' && <label>Order status<select value={filter} onChange={event => { setPage(1); setFilter(event.target.value); }}><option value="">All statuses</option>{statuses.map(status => <option key={status}>{status}</option>)}</select></label>}
          <span>{pageInfo.total} records</span>
        </div>
        {items.length === 0 ? <div className="empty-state" role="status">No {tab} found for these filters.</div> : <div className="admin-table-wrap"><table className="admin-table">
          {tab === 'users' && <><thead><tr><th>Customer</th><th>Joined</th><th>Account</th><th>Action</th></tr></thead><tbody>{items.map(person => <tr key={person._id}><td><b>{person.name}</b><small>{person.email}</small></td><td>{date(person.createdAt)}</td><td><span className={`admin-badge ${person.isSuspended ? 'warning' : 'good'}`}>{person.isSuspended ? 'Suspended' : 'Active'}</span></td><td><button className="outline-button" disabled={!!actionId} onClick={() => perform(`/admin/users/${person._id}/suspension`, { suspended: !person.isSuspended }, `${person.isSuspended ? 'Reactivate' : 'Suspend'} ${person.name}'s account?`)}>{person.isSuspended ? 'Reactivate' : 'Suspend'}</button></td></tr>)}</tbody></>}
          {tab === 'sellers' && <><thead><tr><th>Seller</th><th>Joined</th><th>Approval</th><th>Account</th><th>Actions</th></tr></thead><tbody>{items.map(seller => <tr key={seller._id}><td><b>{seller.name}</b><small>{seller.email}</small></td><td>{date(seller.createdAt)}</td><td><span className={`admin-badge ${seller.sellerApprovalStatus === 'approved' ? 'good' : 'warning'}`}>{seller.sellerApprovalStatus || 'approved'}</span></td><td>{seller.isSuspended ? 'Suspended' : 'Active'}</td><td className="admin-actions">{seller.sellerApprovalStatus !== 'approved' && <button className="outline-button" disabled={!!actionId} onClick={() => perform(`/admin/sellers/${seller._id}/approval`, { status: 'approved' }, `Approve ${seller.name} to list products?`)}>Approve</button>}{seller.sellerApprovalStatus !== 'rejected' && <button className="outline-button danger" disabled={!!actionId} onClick={() => perform(`/admin/sellers/${seller._id}/approval`, { status: 'rejected' }, `Reject ${seller.name}'s seller application?`)}>Reject</button>}<button className="outline-button" disabled={!!actionId} onClick={() => perform(`/admin/users/${seller._id}/suspension`, { suspended: !seller.isSuspended }, `${seller.isSuspended ? 'Reactivate' : 'Suspend'} ${seller.name}'s account?`)}>{seller.isSuspended ? 'Reactivate' : 'Suspend'}</button></td></tr>)}</tbody></>}
          {tab === 'products' && <><thead><tr><th>Product</th><th>Seller</th><th>Price / stock</th><th>Listing</th><th>Action</th></tr></thead><tbody>{items.map(product => <tr key={product._id}><td><b>{product.name}</b><small>{product.category}</small></td><td>{product.sellerId?.name || 'Seller unavailable'}<small>{product.sellerId?.email}</small></td><td>{money(product.price)} / {product.stockQuantity}</td><td><span className={`admin-badge ${product.isActive ? 'good' : 'warning'}`}>{product.isActive ? 'Active' : 'Inactive'}</span></td><td><button className="outline-button" disabled={!!actionId} onClick={() => perform(`/admin/products/${product._id}/active`, { isActive: !product.isActive }, `${product.isActive ? 'Deactivate' : 'Activate'} ${product.name}?`)}>{product.isActive ? 'Deactivate' : 'Activate'}</button></td></tr>)}</tbody></>}
          {tab === 'orders' && <><thead><tr><th>Order</th><th>Customer / seller</th><th>Date</th><th>Total</th><th>Status</th><th>Details</th></tr></thead><tbody>{items.map(order => <tr key={order._id}><td><b>{order._id.slice(-8)}</b><small>{order.items?.length || 0} items</small></td><td>{order.customerId?.name || 'Customer unavailable'}<small>Seller: {order.sellerId?.name || 'Unavailable'}</small></td><td>{date(order.createdAt)}</td><td>{money(order.totalAmount)}</td><td><span className="admin-badge">{order.status}</span></td><td><button className="outline-button" onClick={() => setSelectedOrder(order)}>View details</button></td></tr>)}</tbody></>}
        </table></div>}
        {pageInfo.pages > 1 && <div className="admin-pagination"><span>Page {pageInfo.page} of {pageInfo.pages}</span><div><button className="outline-button" disabled={page <= 1 || loading} onClick={() => setPage(value => value - 1)}>Previous</button><button className="outline-button" disabled={page >= pageInfo.pages || loading} onClick={() => setPage(value => value + 1)}>Next</button></div></div>}
      </>}
    </section>
    {selectedOrder && <div className="modal-backdrop" onMouseDown={event => event.target === event.currentTarget && setSelectedOrder(null)}><section className="admin-order-modal"><button className="modal-close" onClick={() => setSelectedOrder(null)}>×</button><span className="eyebrow muted">ORDER DETAILS</span><h2>Order {selectedOrder._id.slice(-8)}</h2><p>{selectedOrder.customerId?.name} · {selectedOrder.sellerId?.name}</p><p>{selectedOrder.deliveryAddress}</p>{selectedOrder.items?.map((item, index) => <div className="admin-detail-line" key={`${item.productId}-${index}`}><span>{item.productNameSnapshot} × {item.quantity}</span><b>{money(item.lineTotal)}</b></div>)}<div className="admin-detail-line"><b>Total · {selectedOrder.status}</b><b>{money(selectedOrder.totalAmount)}</b></div></section></div>}
  </main>;
}
