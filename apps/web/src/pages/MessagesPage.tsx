import React, { useEffect, useState, useRef, useCallback } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { MessageSquare, Send, ShieldCheck, ExternalLink, MapPin } from 'lucide-react';
import { api, getApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { formatINR } from '../types';

export default function MessagesPage() {
  const { user } = useAuth();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const [threads, setThreads] = useState<any[]>([]);
  const [activeId, setActiveId] = useState<string | null>(searchParams.get('thread'));
  const [messages, setMessages] = useState<any[]>([]);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const bottomRef = useRef<HTMLDivElement>(null);

  const loadThreads = useCallback(async () => {
    try {
      const res = await api.get('/chat/threads');
      const list = res.data.data || [];
      setThreads(list);
      if (!activeId && list.length > 0) {
        setActiveId(list[0].id);
      }
    } catch (err) {
      toast.error(getApiError(err));
    } finally {
      setLoading(false);
    }
  }, [activeId]);

  const loadMessages = useCallback(async (threadId: string) => {
    try {
      const res = await api.get(`/chat/threads/${threadId}/messages`);
      setMessages(res.data.data || []);
      setThreads((prev) => prev.map((t) => (t.id === threadId ? { ...t, unread_count: 0 } : t)));
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (user) loadThreads();
  }, [user, loadThreads]);

  useEffect(() => {
    if (!activeId) return;
    loadMessages(activeId);
    const interval = setInterval(() => loadMessages(activeId), 5000);
    return () => clearInterval(interval);
  }, [activeId, loadMessages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeId || !draft.trim()) return;
    const text = draft.trim();
    setDraft('');
    try {
      const res = await api.post(`/chat/threads/${activeId}/messages`, { body: text });
      setMessages((prev) => [...prev, res.data.data]);
      setThreads((prev) =>
        prev.map((t) => (t.id === activeId ? { ...t, last_message: text, last_msg_time: new Date().toISOString() } : t))
      );
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  if (!user) {
    return (
      <div className="max-w-lg mx-auto py-20 px-4 text-center">
        <MessageSquare className="w-12 h-12 text-brand-600 mx-auto mb-3" />
        <h2 className="text-xl font-bold">Sign in to open Owner–Tenant Chat</h2>
        <Link to="/auth" className="inline-block mt-4 px-5 py-2.5 rounded-xl bg-brand-600 text-white text-sm font-semibold">
          Sign In
        </Link>
      </div>
    );
  }

  const activeThread = threads.find((t) => t.id === activeId);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
      <h1 className="text-2xl font-extrabold text-slate-900 mb-4 flex items-center gap-2">
        <MessageSquare className="w-6 h-6 text-brand-600" /> Direct Messages
      </h1>

      <div className="bg-white rounded-3xl border border-slate-200 shadow-card overflow-hidden grid md:grid-cols-12 min-h-[580px] max-h-[75vh]">
        {/* Thread list */}
        <div className="md:col-span-4 border-r border-slate-200 overflow-y-auto rp-scroll">
          {loading ? (
            <div className="p-6 text-sm text-slate-500">Loading conversations…</div>
          ) : threads.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No chats yet. Open any property listing and click <strong>Chat with Owner</strong> to start messaging!
            </div>
          ) : (
            threads.map((t) => {
              const otherName = t.tenant_id === user.id ? t.owner_name : t.tenant_name;
              const isActive = t.id === activeId;
              return (
                <button
                  key={t.id}
                  onClick={() => { setActiveId(t.id); setSearchParams({ thread: t.id }); }}
                  className={`w-full text-left p-4 border-b border-slate-100 flex gap-3 hover:bg-slate-50 transition-colors ${isActive ? 'bg-blue-50/70' : ''}`}
                >
                  <img src={t.cover_url || '/uploads/seed/living-room.jpg'} alt="" className="w-12 h-12 rounded-xl object-cover shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-bold text-slate-900 truncate flex items-center gap-1">
                        {otherName}
                        {t.tenant_id === user.id && t.owner_ekyc_status === 'approved' && (
                          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        )}
                      </p>
                      {t.unread_count > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-brand-600 text-white text-[10px] font-bold">
                          {t.unread_count}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] font-semibold text-brand-700 truncate">{t.property_title}</p>
                    <p className="text-xs text-slate-500 truncate mt-0.5">{t.last_message || 'Start the conversation'}</p>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Chat area */}
        <div className="md:col-span-8 flex flex-col bg-slate-50">
          {activeThread ? (
            <>
              <div className="px-5 py-3.5 bg-white border-b border-slate-200 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-bold text-slate-900 text-sm truncate">
                    {activeThread.tenant_id === user.id ? activeThread.owner_name : activeThread.tenant_name}
                  </p>
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <Link to={`/properties/${activeThread.property_id}`} className="text-brand-700 font-semibold hover:underline truncate flex items-center gap-1">
                      {activeThread.property_title} <ExternalLink className="w-3 h-3" />
                    </Link>
                    <span>· {formatINR(activeThread.rent)}/mo</span>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 shrink-0">
                  <MapPin className="w-3 h-3" /> {activeThread.locality}
                </span>
              </div>

              <div className="flex-1 overflow-y-auto rp-scroll p-5 space-y-3">
                {messages.map((m) => {
                  const mine = m.sender_id === user.id;
                  return (
                    <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                      <div
                        className={`max-w-[75%] rounded-2xl px-4 py-2.5 text-sm shadow-sm ${
                          mine ? 'bg-brand-600 text-white rounded-br-sm' : 'bg-white border border-slate-200 text-slate-800 rounded-bl-sm'
                        }`}
                      >
                        <p className="leading-relaxed">{m.body}</p>
                        <p className={`text-[10px] mt-1 ${mine ? 'text-blue-200' : 'text-slate-400'}`}>
                          {mine ? 'You' : m.sender_name} · {new Date(m.created_at + 'Z').toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </p>
                      </div>
                    </div>
                  );
                })}
                <div ref={bottomRef} />
              </div>

              <form onSubmit={handleSend} className="p-4 bg-white border-t border-slate-200 flex gap-2">
                <input
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder="Write a message…"
                  className="flex-1 px-4 py-2.5 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-brand-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!draft.trim()}
                  className="px-5 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-sm font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Send className="w-4 h-4" /> Send
                </button>
              </form>
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center text-sm text-slate-500 p-8 text-center">
              Select a conversation on the left to chat directly.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
