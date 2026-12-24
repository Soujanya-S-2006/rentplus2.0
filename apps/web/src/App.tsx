import React, { useState } from 'react';
import { BrowserRouter, Routes, Route, Navigate, Link } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import Navbar from './components/Navbar';
import CopilotWidget from './components/CopilotWidget';
import QrModal from './components/QrModal';
import HomePage from './pages/HomePage';
import SearchPage from './pages/SearchPage';
import PropertyDetailPage from './pages/PropertyDetailPage';
import AuthPage from './pages/AuthPage';
import MessagesPage from './pages/MessagesPage';
import TenantDashboard from './pages/TenantDashboard';
import OwnerDashboard from './pages/OwnerDashboard';
import PropertyFormPage from './pages/PropertyFormPage';
import AdminDashboard from './pages/AdminDashboard';
import AdminLoginPage from './pages/AdminLoginPage';
import VerifyEmailPage from './pages/VerifyEmailPage';
import ResetPasswordPage from './pages/ResetPasswordPage';
import QrPublicPage from './pages/QrPublicPage';

function ProtectedRoute({ children, roles }: { children: React.ReactNode; roles?: string[] }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="p-16 text-center text-sm text-slate-500">Loading session…</div>;
  if (!user) return <Navigate to="/auth" replace />;
  if (roles && !roles.includes(user.role)) return <Navigate to="/" replace />;
  return <>{children}</>;
}

function Footer() {
  return (
    <footer className="bg-slate-900 text-slate-300 border-t border-slate-800 mt-12">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 flex flex-col sm:flex-row justify-between gap-6">
        <div className="space-y-2 max-w-sm">
          <div className="flex items-center gap-2 text-white font-extrabold text-lg">
            <ShieldCheck className="w-5 h-5 text-blue-400" /> RentPlus
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Trust-first direct owner-to-tenant rental platform supporting Houses, Apartments, Hostels, PGs & Lease availability. Powered by SQLite, Express, React & optional Python FastAPI AI service.
          </p>
          <p className="text-[11px] text-amber-300">Manual admin review for owner KYC & listings. Sandbox email/SMS adapters only in development.</p>
        </div>
        <div className="flex flex-wrap gap-8 text-xs">
          <div className="space-y-2">
            <p className="font-bold text-white uppercase tracking-wider">Browse</p>
            <Link to="/search?type=house,apartment" className="block hover:text-white">Houses & Flats</Link>
            <Link to="/search?type=hostel" className="block hover:text-white">Hostels</Link>
            <Link to="/search?type=pg" className="block hover:text-white">PGs & Co-Living</Link>
            <Link to="/search?type=lease" className="block hover:text-white">Lease Properties</Link>
          </div>
          <div className="space-y-2">
            <p className="font-bold text-white uppercase tracking-wider">Platform</p>
            <Link to="/auth" className="block hover:text-white">Sign In / Register</Link>
            <Link to="/messages" className="block hover:text-white">Owner–Tenant Chat</Link>
            <Link to="/search?minTrust=85" className="block hover:text-white">Verified High-Trust</Link>
          </div>
        </div>
      </div>
    </footer>
  );
}

function AppShell() {
  const [qrOpen, setQrOpen] = useState(false);

  return (
    <div className="min-h-screen flex flex-col">
      <Navbar onOpenQrScanner={() => setQrOpen(true)} />
      <main className="flex-1">
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/search" element={<SearchPage />} />
          <Route path="/properties/:id" element={<PropertyDetailPage />} />
          <Route path="/auth" element={<AuthPage />} />
          <Route path="/admin/login" element={<AdminLoginPage />} />
          <Route path="/verify-email" element={<VerifyEmailPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/p/:publicToken" element={<QrPublicPage />} />
          <Route path="/messages" element={<ProtectedRoute><MessagesPage /></ProtectedRoute>} />
          <Route path="/tenant/dashboard" element={<ProtectedRoute roles={['tenant']}><TenantDashboard /></ProtectedRoute>} />
          <Route path="/owner/dashboard" element={<ProtectedRoute roles={['owner']}><OwnerDashboard /></ProtectedRoute>} />
          <Route path="/owner/listings/new" element={<ProtectedRoute roles={['owner']}><PropertyFormPage /></ProtectedRoute>} />
          <Route path="/owner/listings/:id/edit" element={<ProtectedRoute roles={['owner']}><PropertyFormPage /></ProtectedRoute>} />
          <Route path="/admin/dashboard" element={<ProtectedRoute roles={['admin']}><AdminDashboard /></ProtectedRoute>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      <Footer />
      <CopilotWidget />
      <QrModal open={qrOpen} onClose={() => setQrOpen(false)} />
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <AppShell />
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}
