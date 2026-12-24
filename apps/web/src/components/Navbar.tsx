import React, { useState, useEffect } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import {
  ShieldCheck,
  Search,
  MessageSquare,
  Bell,
  QrCode,
  LayoutDashboard,
  LogOut,
  Menu,
  X,
  PlusCircle,
  Heart,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { api } from '../api/client';

export default function Navbar({ onOpenQrScanner }: { onOpenQrScanner: () => void }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifs, setNotifs] = useState<any[]>([]);
  const [unreadNotifs, setUnreadNotifs] = useState(0);
  const [unreadMsgs, setUnreadMsgs] = useState(0);

  useEffect(() => {
    if (!user) {
      setNotifs([]);
      setUnreadNotifs(0);
      setUnreadMsgs(0);
      return;
    }
    const loadCounts = async () => {
      try {
        const [nRes, cRes] = await Promise.all([
          api.get('/notifications'),
          api.get('/chat/threads'),
        ]);
        setNotifs(nRes.data.data.items || []);
        setUnreadNotifs(nRes.data.data.unread_count || 0);
        const totalUnread = (cRes.data.data || []).reduce((s: number, t: any) => s + (t.unread_count || 0), 0);
        setUnreadMsgs(totalUnread);
      } catch {
        // ignore transient poll errors
      }
    };
    loadCounts();
    const interval = setInterval(loadCounts, 20000);
    return () => clearInterval(interval);
  }, [user, location.pathname]);

  const markAllRead = async () => {
    try {
      await api.post('/notifications/read-all');
      setNotifs((prev) => prev.map((n) => ({ ...n, is_read: true })));
      setUnreadNotifs(0);
    } catch {
      // ignore
    }
  };

  const handleLogout = async () => {
    await logout();
    navigate('/');
    setMenuOpen(false);
  };

  const dashboardPath =
    user?.role === 'admin'
      ? '/admin/dashboard'
      : user?.role === 'owner'
        ? '/owner/dashboard'
        : '/tenant/dashboard';

  return (
    <header className="sticky top-0 z-40 bg-white/95 backdrop-blur border-b border-slate-200">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
        {/* Brand */}
        <Link to="/" className="flex items-center gap-2.5 shrink-0">
          <div className="w-9 h-9 rounded-xl bg-brand-600 flex items-center justify-center shadow-sm">
            <ShieldCheck className="w-5 h-5 text-white" />
          </div>
          <div className="leading-tight">
            <span className="text-lg font-extrabold text-slate-900 tracking-tight">
              Rent<span className="text-brand-600">Plus</span>
            </span>
            <p className="text-[10px] font-medium text-slate-500 -mt-0.5 hidden sm:block">
              Trust-First Rentals
            </p>
          </div>
        </Link>

        {/* Desktop Nav */}
        <nav className="hidden lg:flex items-center gap-1">
          {[
            { label: 'Explore', to: '/search', icon: Search },
            { label: 'Houses', to: '/search?type=house,apartment,villa,studio' },
            { label: 'Hostels', to: '/search?type=hostel' },
            { label: 'PGs', to: '/search?type=pg' },
            { label: 'Lease', to: '/search?type=lease' },
          ].map((item) => (
            <Link
              key={item.label}
              to={item.to}
              className="px-3 py-2 rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-100 hover:text-brand-600 transition-colors"
            >
              {item.label}
            </Link>
          ))}
        </nav>

        {/* Right Actions */}
        <div className="flex items-center gap-2">
          <button
            onClick={onOpenQrScanner}
            title="Scan or open Property QR Code"
            className="hidden sm:flex items-center gap-1.5 px-2.5 py-2 rounded-lg text-sm font-medium text-slate-700 hover:bg-slate-100 transition-colors"
          >
            <QrCode className="w-4 h-4 text-brand-600" />
            <span className="hidden md:inline">QR Check</span>
          </button>

          {user ? (
            <>
              <Link
                to="/messages"
                className="relative p-2 rounded-lg text-slate-700 hover:bg-slate-100 transition-colors"
                title="Messages (Owner–Tenant Chat)"
              >
                <MessageSquare className="w-5 h-5" />
                {unreadMsgs > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-brand-600 text-white text-[10px] font-bold flex items-center justify-center">
                    {unreadMsgs}
                  </span>
                )}
              </Link>

              {/* Notifications */}
              <div className="relative">
                <button
                  onClick={() => setNotifOpen((v) => !v)}
                  className="relative p-2 rounded-lg text-slate-700 hover:bg-slate-100 transition-colors"
                  title="Notifications"
                >
                  <Bell className="w-5 h-5" />
                  {unreadNotifs > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center">
                      {unreadNotifs}
                    </span>
                  )}
                </button>
                {notifOpen && (
                  <div className="absolute right-0 mt-2 w-80 bg-white border border-slate-200 rounded-2xl shadow-elevated overflow-hidden z-50">
                    <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
                      <span className="font-semibold text-sm text-slate-900">Notifications</span>
                      {unreadNotifs > 0 && (
                        <button onClick={markAllRead} className="text-xs text-brand-600 font-medium hover:underline">
                          Mark all read
                        </button>
                      )}
                    </div>
                    <div className="max-h-72 overflow-y-auto rp-scroll divide-y divide-slate-100">
                      {notifs.length === 0 ? (
                        <p className="p-4 text-sm text-slate-500 text-center">No notifications yet</p>
                      ) : (
                        notifs.slice(0, 8).map((n) => (
                          <button
                            key={n.id}
                            onClick={() => {
                              setNotifOpen(false);
                              api.patch(`/notifications/${n.id}/read`).catch(() => {});
                              if (n.link_url) navigate(n.link_url);
                            }}
                            className={`w-full text-left px-4 py-3 hover:bg-slate-50 transition-colors ${!n.is_read ? 'bg-blue-50/50' : ''}`}
                          >
                            <p className="text-xs font-semibold text-slate-900">{n.title}</p>
                            <p className="text-xs text-slate-600 mt-0.5 line-clamp-2">{n.body}</p>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>

              {user.role === 'owner' && (
                <Link
                  to="/owner/listings/new"
                  className="hidden md:flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 transition-colors"
                >
                  <PlusCircle className="w-4 h-4" /> List Property
                </Link>
              )}

              <Link
                to={dashboardPath}
                className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-sm font-medium text-slate-800"
              >
                <LayoutDashboard className="w-4 h-4 text-brand-600" />
                <span className="max-w-[110px] truncate">{user.name.split(' ')[0]}</span>
                <span className="text-[10px] uppercase font-bold px-1.5 py-0.5 rounded bg-brand-50 text-brand-700">
                  {user.role}
                </span>
              </Link>

              <button
                onClick={handleLogout}
                title="Sign out"
                className="hidden sm:flex p-2 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 transition-colors"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </>
          ) : (
            <div className="flex items-center gap-3">
              <Link to="/admin/login" className="hidden sm:inline text-xs font-medium text-slate-500 hover:text-slate-800">
                Admin
              </Link>
              <Link
                to="/auth"
                className="px-4 py-2 rounded-lg bg-brand-600 text-white text-sm font-semibold hover:bg-brand-700 transition-colors shadow-sm"
              >
                Sign In
              </Link>
            </div>
          )}

          {/* Mobile menu toggle */}
          <button
            onClick={() => setMenuOpen((v) => !v)}
            className="lg:hidden p-2 rounded-lg text-slate-700 hover:bg-slate-100"
            aria-label="Toggle menu"
          >
            {menuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Drawer */}
      {menuOpen && (
        <div className="lg:hidden border-t border-slate-200 bg-white px-4 py-3 space-y-1 shadow-lg">
          <Link to="/search" onClick={() => setMenuOpen(false)} className="block px-3 py-2 rounded-lg text-sm font-medium hover:bg-slate-100">Explore All</Link>
          <Link to="/search?type=house,apartment,villa,studio" onClick={() => setMenuOpen(false)} className="block px-3 py-2 rounded-lg text-sm font-medium hover:bg-slate-100">Houses & Flats</Link>
          <Link to="/search?type=hostel" onClick={() => setMenuOpen(false)} className="block px-3 py-2 rounded-lg text-sm font-medium hover:bg-slate-100">Hostels</Link>
          <Link to="/search?type=pg" onClick={() => setMenuOpen(false)} className="block px-3 py-2 rounded-lg text-sm font-medium hover:bg-slate-100">PGs & Co-Living</Link>
          <Link to="/search?type=lease" onClick={() => setMenuOpen(false)} className="block px-3 py-2 rounded-lg text-sm font-medium hover:bg-slate-100">Lease Properties</Link>
          <button onClick={() => { setMenuOpen(false); onOpenQrScanner(); }} className="w-full text-left px-3 py-2 rounded-lg text-sm font-medium hover:bg-slate-100">QR Verification Check</button>
          {!user && (
            <Link to="/admin/login" onClick={() => setMenuOpen(false)} className="block px-3 py-2 rounded-lg text-sm font-medium text-slate-600 hover:bg-slate-100">Administrator Sign In</Link>
          )}
          {user && (
            <>
              <div className="border-t border-slate-100 my-2" />
              <Link to={dashboardPath} onClick={() => setMenuOpen(false)} className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-semibold text-brand-700 bg-brand-50">
                <LayoutDashboard className="w-4 h-4" /> My Dashboard ({user.role})
              </Link>
              {user.role === 'tenant' && (
                <Link to="/tenant/dashboard" onClick={() => setMenuOpen(false)} className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium hover:bg-slate-100">
                  <Heart className="w-4 h-4" /> Shortlist & Tours
                </Link>
              )}
              {user.role === 'owner' && (
                <Link to="/owner/listings/new" onClick={() => setMenuOpen(false)} className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium text-emerald-700 hover:bg-emerald-50">
                  <PlusCircle className="w-4 h-4" /> Add New Listing
                </Link>
              )}
              <button onClick={handleLogout} className="w-full text-left flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium text-red-600 hover:bg-red-50">
                <LogOut className="w-4 h-4" /> Sign Out
              </button>
            </>
          )}
        </div>
      )}
    </header>
  );
}
