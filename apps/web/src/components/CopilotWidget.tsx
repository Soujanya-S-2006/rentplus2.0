import React, { useState, useRef, useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Sparkles, X, Send, Bot, User as UserIcon, MapPin, ShieldCheck } from 'lucide-react';
import { api, getApiError } from '../api/client';
import { formatINR } from '../types';

interface Message {
  role: 'user' | 'assistant';
  content: string;
  matchedProperties?: any[];
  suggestions?: Array<{ label: string; href?: string; query?: string }>;
}

const DEFAULT_SUGGESTIONS = [
  { label: 'PGs with meals under ₹15k', query: 'Find PG with meals under 15k' },
  { label: 'Student hostels available', query: 'Show hostels available' },
  { label: 'Lease properties', query: 'Find lease properties' },
  { label: 'Estimate fair rent in Indiranagar', query: 'Estimate fair rent for 2 BHK apartment in Indiranagar' },
  { label: 'How Trust Score works', query: 'How is the trust score calculated?' },
];

function renderSimpleMarkdown(text: string) {
  return text.split('\n').map((line, i) => {
    const parts = line.split(/(\*\*.*?\*\*|\*.*?\*|`.*?`)/g).map((seg, j) => {
      if (seg.startsWith('**') && seg.endsWith('**')) return <strong key={j} className="font-semibold text-slate-900">{seg.slice(2, -2)}</strong>;
      if (seg.startsWith('*') && seg.endsWith('*')) return <em key={j} className="italic">{seg.slice(1, -1)}</em>;
      if (seg.startsWith('`') && seg.endsWith('`')) return <code key={j} className="px-1 py-0.5 rounded bg-slate-100 text-[11px] font-mono">{seg.slice(1, -1)}</code>;
      return <span key={j}>{seg}</span>;
    });
    return <p key={i} className={line.trim() === '' ? 'h-2' : 'leading-relaxed'}>{parts}</p>;
  });
}

export default function CopilotWidget() {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [sessionId, setSessionId] = useState<string>(() => {
    const saved = sessionStorage.getItem('rp_copilot_session');
    if (saved) return saved;
    const id = `cp-${Date.now()}`;
    sessionStorage.setItem('rp_copilot_session', id);
    return id;
  });
  const [messages, setMessages] = useState<Message[]>([
    {
      role: 'assistant',
      content: 'Hi! I’m **RentPlus Copilot**. I can help you find verified **houses, hostels, PGs & lease properties**, compare **trust scores**, estimate **fair rent**, and check **Bengaluru listings** directly from our database.',
      suggestions: DEFAULT_SUGGESTIONS,
    },
  ]);

  const endRef = useRef<HTMLDivElement>(null);
  const location = useLocation();
  const propMatch = location.pathname.match(/^\/properties\/([^/]+)/);
  const currentPropertyId = propMatch ? propMatch[1] : null;

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, open]);

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || loading) return;
    setInput('');
    setMessages((prev) => [...prev, { role: 'user', content: text }]);
    setLoading(true);
    try {
      const res = await api.post('/copilot/chat', {
        message: text,
        session_id: sessionId,
        property_id: currentPropertyId,
      });
      const data = res.data.data;
      if (data.sessionId) setSessionId(data.sessionId);
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: data.reply,
          matchedProperties: data.matchedProperties || [],
          suggestions: data.suggestions || [],
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: `Sorry, I ran into a temporary issue: ${getApiError(err)}`,
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      {/* Floating Button */}
      {!open && (
        <button
          onClick={() => setOpen(true)}
          className="fixed bottom-6 left-6 z-50 flex items-center gap-2.5 px-4 py-3 rounded-full bg-slate-900 hover:bg-brand-600 text-white shadow-elevated transition-all duration-200 group"
          aria-label="Open RentPlus Copilot"
        >
          <Sparkles className="w-5 h-5 text-amber-300 group-hover:rotate-12 transition-transform" />
          <span className="text-sm font-semibold">Ask Copilot</span>
        </button>
      )}

      {/* Drawer */}
      {open && (
        <div className="fixed bottom-4 left-4 right-4 sm:right-auto sm:w-[400px] h-[560px] max-h-[82vh] z-50 bg-white border border-slate-200 rounded-2xl shadow-elevated flex flex-col overflow-hidden">
          {/* Header */}
          <div className="px-4 py-3 bg-gradient-to-r from-slate-900 to-brand-800 text-white flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-white/15 flex items-center justify-center">
                <Sparkles className="w-4 h-4 text-amber-300" />
              </div>
              <div>
                <h3 className="text-sm font-bold leading-none">RentPlus Copilot</h3>
                <p className="text-[11px] text-blue-200 mt-0.5">
                  {currentPropertyId ? 'Context-aware for this listing' : 'Grounded in live SQLite listings'}
                </p>
              </div>
            </div>
            <button onClick={() => setOpen(false)} className="p-1.5 rounded-lg hover:bg-white/15" aria-label="Close Copilot">
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto rp-scroll p-4 space-y-4 bg-slate-50">
            {messages.map((m, idx) => (
              <div key={idx} className={`flex gap-2.5 ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                {m.role === 'assistant' && (
                  <div className="w-7 h-7 rounded-full bg-brand-600 text-white flex items-center justify-center shrink-0 mt-0.5">
                    <Bot className="w-4 h-4" />
                  </div>
                )}
                <div className={`max-w-[85%] space-y-2 ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
                  <div
                    className={`rounded-2xl px-3.5 py-2.5 text-xs shadow-sm ${
                      m.role === 'user'
                        ? 'bg-brand-600 text-white rounded-br-sm'
                        : 'bg-white text-slate-700 border border-slate-200 rounded-bl-sm'
                    }`}
                  >
                    {m.role === 'user' ? m.content : renderSimpleMarkdown(m.content)}
                  </div>

                  {/* Matched property cards */}
                  {m.matchedProperties && m.matchedProperties.length > 0 && (
                    <div className="space-y-1.5">
                      {m.matchedProperties.map((p: any) => (
                        <Link
                          key={p.id}
                          to={`/properties/${p.id}`}
                          onClick={() => setOpen(false)}
                          className="flex items-center gap-2.5 p-2 rounded-xl bg-white border border-slate-200 hover:border-brand-400 transition-colors shadow-sm"
                        >
                          <img
                            src={p.cover_url || '/uploads/seed/living-room.jpg'}
                            alt={p.title}
                            className="w-14 h-12 rounded-lg object-cover shrink-0"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-bold text-slate-900 truncate">{p.title}</p>
                            <div className="flex items-center gap-2 text-[11px] text-slate-500 mt-0.5">
                              <span className="font-semibold text-brand-700">{formatINR(p.rent)}/mo</span>
                              <span className="inline-flex items-center gap-0.5 text-emerald-700 font-semibold">
                                <ShieldCheck className="w-3 h-3" /> {p.trust_score ?? 0}
                              </span>
                              <span className="inline-flex items-center gap-0.5 truncate">
                                <MapPin className="w-3 h-3" /> {p.locality}
                              </span>
                            </div>
                          </div>
                        </Link>
                      ))}
                    </div>
                  )}

                  {/* Quick suggestions */}
                  {m.suggestions && m.suggestions.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {m.suggestions.map((s, si) =>
                        s.href ? (
                          <Link
                            key={si}
                            to={s.href}
                            onClick={() => setOpen(false)}
                            className="px-2.5 py-1 rounded-full bg-brand-50 text-brand-700 border border-brand-200 text-[11px] font-medium hover:bg-brand-100"
                          >
                            {s.label} →
                          </Link>
                        ) : (
                          <button
                            key={si}
                            onClick={() => sendMessage(s.query)}
                            className="px-2.5 py-1 rounded-full bg-white text-slate-700 border border-slate-200 text-[11px] font-medium hover:border-brand-400 hover:text-brand-700"
                          >
                            {s.label}
                          </button>
                        )
                      )}
                    </div>
                  )}
                </div>
                {m.role === 'user' && (
                  <div className="w-7 h-7 rounded-full bg-slate-200 text-slate-700 flex items-center justify-center shrink-0 mt-0.5">
                    <UserIcon className="w-4 h-4" />
                  </div>
                )}
              </div>
            ))}
            {loading && (
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <Bot className="w-4 h-4 animate-pulse text-brand-600" />
                Searching verified listings…
              </div>
            )}
            <div ref={endRef} />
          </div>

          {/* Input */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendMessage();
            }}
            className="p-3 bg-white border-t border-slate-200 flex items-center gap-2"
          >
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask: Find PG with meals, lease, fair rent…"
              className="flex-1 px-3 py-2 text-sm rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              className="p-2.5 rounded-xl bg-brand-600 text-white hover:bg-brand-700 disabled:opacity-50"
              aria-label="Send message to Copilot"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      )}
    </>
  );
}
