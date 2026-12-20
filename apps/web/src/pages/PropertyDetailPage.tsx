import React, { useEffect, useState, useCallback } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import {
  MapPin,
  ShieldCheck,
  Star,
  ExternalLink,
  Navigation,
  MessageSquare,
  Calendar,
  Flag,
  Heart,
  QrCode,
  Download,
  Video,
  Camera,
  ChevronLeft,
  ChevronRight,
  Utensils,
  BedDouble,
  Clock,
  FileSignature,
  CheckCircle2,
  Send,
  Trash2,
  Reply,
  Phone,
  Mail,
  X,
} from 'lucide-react';
import { api, getApiError } from '../api/client';
import { Property, formatINR, getTypeBadgeLabel } from '../types';
import TrustScoreMeter from '../components/TrustScoreMeter';
import FairRentGauge from '../components/FairRentGauge';
import MapPanel from '../components/MapPanel';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

export default function PropertyDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const toast = useToast();

  const [property, setProperty] = useState<Property | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Gallery / Tour
  const [mediaTab, setMediaTab] = useState<'photos' | 'virtual' | 'video'>('photos');
  const [activePhotoIdx, setActivePhotoIdx] = useState(0);

  // Ratings
  const [ratingsData, setRatingsData] = useState<{ average: number; count: number; breakdown: Record<number, number>; reviews: any[] }>({
    average: 0,
    count: 0,
    breakdown: { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 },
    reviews: [],
  });
  const [myRating, setMyRating] = useState(5);
  const [myReviewTitle, setMyReviewTitle] = useState('');
  const [myReviewText, setMyReviewText] = useState('');
  const [replyTexts, setReplyTexts] = useState<Record<string, string>>({});

  // Comments
  const [comments, setComments] = useState<any[]>([]);
  const [commentBody, setCommentBody] = useState('');
  const [replyToComment, setReplyToComment] = useState<string | null>(null);
  const [replyBody, setReplyBody] = useState('');

  // House Tour Booking
  const [tourType, setTourType] = useState<'in_person' | 'video_call'>('in_person');
  const [tourDate, setTourDate] = useState('2026-12-26');
  const [tourSlot, setTourSlot] = useState('10:30 AM - 11:00 AM');
  const [tourNotes, setTourNotes] = useState('');

  // Enquiry
  const [enqMessage, setEnqMessage] = useState('');
  const [enqTime, setEnqTime] = useState('Evenings 6–8 PM');
  const [showEnquiryForm, setShowEnquiryForm] = useState(false);

  // Report modal
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState<'fake' | 'already_rented' | 'wrong_details' | 'broker' | 'other'>('wrong_details');
  const [reportNotes, setReportNotes] = useState('');

  // QR SVG preview
  const [qrSvg, setQrSvg] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError('');
    try {
      const [pRes, rRes, cRes] = await Promise.all([
        api.get(`/properties/${id}`),
        api.get(`/properties/${id}/ratings`),
        api.get(`/properties/${id}/comments`),
      ]);
      setProperty(pRes.data.data);
      setRatingsData(rRes.data.data);
      setComments(cRes.data.data || []);
      api.get(`/properties/${id}/qr`).then((qrRes) => setQrSvg(qrRes.data.data?.svg || null)).catch(() => {});
    } catch (err) {
      setError(getApiError(err, 'Could not load property details.'));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const requireAuthOrRedirect = () => {
    if (!user) {
      toast.info('Please sign in first to continue.');
      navigate('/auth');
      return false;
    }
    return true;
  };

  const handleShortlist = async () => {
    if (!property || !requireAuthOrRedirect()) return;
    try {
      if (property.is_shortlisted) {
        await api.delete(`/shortlists/${property.id}`);
        setProperty({ ...property, is_shortlisted: false });
        toast.info('Removed from shortlist');
      } else {
        await api.post('/shortlists', { property_id: property.id });
        setProperty({ ...property, is_shortlisted: true });
        toast.success('Added to shortlist');
      }
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  const handleStartChat = async () => {
    if (!property || !requireAuthOrRedirect()) return;
    if (property.owner_id === user?.id) {
      navigate('/messages');
      return;
    }
    try {
      const res = await api.post('/chat/threads', {
        property_id: property.id,
        initial_message: `Hi ${property.owner?.name?.split(' ')[0] || ''}, I'm interested in "${property.title}" (${formatINR(property.rent)}/mo). Is it currently available?`,
      });
      navigate(`/messages?thread=${res.data.data.id}`);
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  const handleBookTour = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!property || !requireAuthOrRedirect()) return;
    try {
      await api.post(`/properties/${property.id}/tours`, {
        tour_type: tourType,
        scheduled_date: tourDate,
        scheduled_slot: tourSlot,
        notes: tourNotes,
      });
      toast.success('House tour request sent! Track status in your dashboard.');
      setTourNotes('');
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  const handleSendEnquiry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!property || !requireAuthOrRedirect()) return;
    try {
      await api.post(`/properties/${property.id}/enquiries`, {
        message: enqMessage,
        preferred_contact_time: enqTime,
      });
      toast.success('Enquiry sent! Owner contact details are now unlocked.');
      setEnqMessage('');
      setShowEnquiryForm(false);
      loadAll();
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  const handleSubmitRating = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!property || !requireAuthOrRedirect()) return;
    try {
      await api.post(`/properties/${property.id}/ratings`, {
        rating: myRating,
        title: myReviewTitle,
        review_text: myReviewText,
      });
      toast.success('Rating & review saved!');
      setMyReviewTitle('');
      setMyReviewText('');
      const rRes = await api.get(`/properties/${property.id}/ratings`);
      setRatingsData(rRes.data.data);
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  const handleOwnerReply = async (ratingId: string) => {
    const reply = (replyTexts[ratingId] || '').trim();
    if (!reply) return;
    try {
      await api.patch(`/ratings/${ratingId}/reply`, { reply });
      toast.success('Reply posted!');
      setReplyTexts((p) => ({ ...p, [ratingId]: '' }));
      const rRes = await api.get(`/properties/${id}/ratings`);
      setRatingsData(rRes.data.data);
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  const handlePostComment = async (e: React.FormEvent, parentId?: string) => {
    e.preventDefault();
    if (!property || !requireAuthOrRedirect()) return;
    const text = parentId ? replyBody : commentBody;
    if (!text.trim()) return;
    try {
      await api.post(`/properties/${property.id}/comments`, {
        body: text.trim(),
        parent_id: parentId || null,
      });
      toast.success(parentId ? 'Reply posted!' : 'Comment posted!');
      if (parentId) {
        setReplyBody('');
        setReplyToComment(null);
      } else {
        setCommentBody('');
      }
      const cRes = await api.get(`/properties/${property.id}/comments`);
      setComments(cRes.data.data || []);
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    try {
      await api.delete(`/comments/${commentId}`);
      toast.info('Comment deleted');
      const cRes = await api.get(`/properties/${id}/comments`);
      setComments(cRes.data.data || []);
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!property || !requireAuthOrRedirect()) return;
    try {
      await api.post(`/properties/${property.id}/reports`, {
        reason: reportReason,
        notes: reportNotes,
      });
      toast.success('Report submitted for admin review.');
      setReportOpen(false);
      setReportNotes('');
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 space-y-6">
        <div className="h-96 rounded-3xl bg-slate-200 animate-pulse" />
        <div className="grid lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 h-64 rounded-2xl bg-slate-200 animate-pulse" />
          <div className="h-64 rounded-2xl bg-slate-200 animate-pulse" />
        </div>
      </div>
    );
  }

  if (error || !property) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-20 text-center">
        <h2 className="text-2xl font-bold text-slate-900">Listing unavailable</h2>
        <p className="text-slate-600 mt-2">{error || 'This property could not be found.'}</p>
        <Link to="/search" className="inline-block mt-6 px-5 py-2.5 rounded-xl bg-brand-600 text-white font-semibold text-sm">
          Back to Explore
        </Link>
      </div>
    );
  }

  const images = property.images && property.images.length > 0
    ? property.images
    : [{ id: 'fallback', url: '/uploads/seed/living-room.jpg', room_label: 'Property View', caption: property.title }];
  const tourRooms = property.virtual_tour_rooms && property.virtual_tour_rooms.length > 0
    ? property.virtual_tour_rooms
    : images.map((img) => ({ label: img.room_label || 'Room', image_url: img.url, caption: img.caption }));
  const activeImg = images[activePhotoIdx] || images[0];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 pb-20 space-y-8">
      {/* Breadcrumb & Top Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs font-medium text-slate-500 flex items-center gap-2">
          <Link to="/" className="hover:text-brand-600">Home</Link> /
          <Link to={`/search?type=${property.property_type}`} className="hover:text-brand-600 capitalize">{getTypeBadgeLabel(property.property_type)}</Link> /
          <span className="text-slate-800 truncate max-w-[200px]">{property.locality}</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={handleShortlist}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition-colors ${
              property.is_shortlisted ? 'bg-red-50 border-red-200 text-red-600' : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Heart className={`w-4 h-4 ${property.is_shortlisted ? 'fill-red-500' : ''}`} />
            {property.is_shortlisted ? 'Saved' : 'Shortlist'}
          </button>
          <button
            onClick={() => requireAuthOrRedirect() && setReportOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-600 hover:text-red-600 hover:border-red-200"
          >
            <Flag className="w-3.5 h-3.5" /> Report
          </button>
        </div>
      </div>

      {/* Main Layout */}
      <div className="grid lg:grid-cols-3 gap-8 items-start">
        {/* LEFT COLUMN */}
        <div className="lg:col-span-2 space-y-6">
          {/* Media Tabs: House Photos | Virtual House Tour | Video Tour */}
          <div className="bg-white rounded-3xl border border-slate-200 shadow-card overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => setMediaTab('photos')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${mediaTab === 'photos' ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-slate-200'}`}
                >
                  <Camera className="w-3.5 h-3.5" /> Photos ({images.length})
                </button>
                <button
                  onClick={() => setMediaTab('virtual')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${mediaTab === 'virtual' ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-slate-200'}`}
                >
                  <Navigation className="w-3.5 h-3.5" /> House Tour Walkthrough
                </button>
                {property.video_tour_url && (
                  <button
                    onClick={() => setMediaTab('video')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${mediaTab === 'video' ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-slate-200'}`}
                  >
                    <Video className="w-3.5 h-3.5" /> Video Tour
                  </button>
                )}
              </div>
              <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-full capitalize">
                Status: {property.status.replace(/_/g, ' ')}
              </span>
            </div>

            {mediaTab === 'video' && property.video_tour_url ? (
              <div className="aspect-[16/9] bg-slate-900">
                <iframe
                  title="House Video Tour"
                  src={property.video_tour_url}
                  className="w-full h-full border-0"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                />
              </div>
            ) : (
              <div>
                <div className="relative aspect-[16/9] bg-slate-100">
                  <img
                    src={mediaTab === 'virtual' ? tourRooms[activePhotoIdx]?.image_url || activeImg.url : activeImg.url}
                    alt={activeImg.caption || property.title}
                    className="w-full h-full object-cover"
                  />
                  {/* Prev/Next controls */}
                  {(mediaTab === 'virtual' ? tourRooms.length : images.length) > 1 && (
                    <>
                      <button
                        onClick={() => {
                          const len = mediaTab === 'virtual' ? tourRooms.length : images.length;
                          setActivePhotoIdx((i) => (i - 1 + len) % len);
                        }}
                        className="absolute left-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-slate-900/70 hover:bg-slate-900 text-white flex items-center justify-center"
                        aria-label="Previous photo"
                      >
                        <ChevronLeft className="w-5 h-5" />
                      </button>
                      <button
                        onClick={() => {
                          const len = mediaTab === 'virtual' ? tourRooms.length : images.length;
                          setActivePhotoIdx((i) => (i + 1) % len);
                        }}
                        className="absolute right-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-slate-900/70 hover:bg-slate-900 text-white flex items-center justify-center"
                        aria-label="Next photo"
                      >
                        <ChevronRight className="w-5 h-5" />
                      </button>
                    </>
                  )}
                  <div className="absolute bottom-3 left-3 right-3 flex items-end justify-between gap-2">
                    <div className="px-3 py-1.5 rounded-xl bg-slate-900/75 text-white backdrop-blur-sm">
                      <p className="text-xs font-bold">
                        {mediaTab === 'virtual' ? `Room Tour: ${tourRooms[activePhotoIdx]?.label}` : activeImg.room_label || 'Property Photo'}
                      </p>
                      {(mediaTab === 'virtual' ? tourRooms[activePhotoIdx]?.caption : activeImg.caption) && (
                        <p className="text-[11px] text-slate-200">{mediaTab === 'virtual' ? tourRooms[activePhotoIdx]?.caption : activeImg.caption}</p>
                      )}
                    </div>
                  </div>
                </div>

                {/* Room selector / Thumbnails */}
                <div className="p-3 bg-white flex gap-2 overflow-x-auto rp-scroll">
                  {(mediaTab === 'virtual' ? tourRooms : images).map((item: any, idx: number) => (
                    <button
                      key={idx}
                      onClick={() => setActivePhotoIdx(idx)}
                      className={`shrink-0 rounded-xl overflow-hidden border-2 transition-all text-left ${
                        idx === activePhotoIdx ? 'border-brand-600 ring-2 ring-brand-200' : 'border-transparent opacity-80 hover:opacity-100'
                      }`}
                    >
                      <img src={item.url || item.image_url} alt={item.label || item.room_label || ''} className="w-24 h-16 object-cover" />
                      <div className="px-1.5 py-0.5 bg-slate-50 text-[10px] font-semibold text-slate-700 truncate w-24">
                        {item.label || item.room_label || `Photo ${idx + 1}`}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Title & Core Facts */}
          <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-card space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2.5 py-0.5 rounded-full bg-slate-900 text-white text-xs font-semibold">
                    {getTypeBadgeLabel(property.property_type)}
                  </span>
                  {property.owner?.verified && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-semibold">
                      <ShieldCheck className="w-3.5 h-3.5" /> Verified Owner
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-800 text-xs font-semibold">
                    <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                    {ratingsData.average.toFixed(1)} ({ratingsData.count} review{ratingsData.count !== 1 ? 's' : ''})
                  </span>
                </div>
                <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900">{property.title}</h1>
                <a
                  href={property.google_maps_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-700 hover:underline"
                >
                  <MapPin className="w-4 h-4 shrink-0" />
                  {property.address}, {property.locality}, {property.city} - {property.pincode}
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>

              <div className="text-left sm:text-right">
                <p className="text-3xl font-extrabold text-slate-900">
                  {formatINR(property.rent)}
                  <span className="text-sm font-medium text-slate-500">/mo</span>
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  Deposit: <strong>{formatINR(property.deposit)}</strong>
                  {property.maintenance_fee > 0 ? ` · Maint. ${formatINR(property.maintenance_fee)}/mo` : ''}
                </p>
              </div>
            </div>

            {/* Key Stats Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4 border-t border-slate-100">
              <div className="p-3 rounded-xl bg-slate-50">
                <p className="text-[11px] text-slate-500">Area / Floor</p>
                <p className="text-sm font-bold text-slate-900">{property.area_sqft} sq ft · F{property.floor}/{property.total_floors}</p>
              </div>
              <div className="p-3 rounded-xl bg-slate-50">
                <p className="text-[11px] text-slate-500">Furnishing</p>
                <p className="text-sm font-bold text-slate-900 capitalize">{property.furnishing.replace('_', ' ')}</p>
              </div>
              <div className="p-3 rounded-xl bg-slate-50">
                <p className="text-[11px] text-slate-500">Configuration</p>
                <p className="text-sm font-bold text-slate-900">
                  {property.property_type === 'pg' || property.property_type === 'hostel'
                    ? `${property.sharing_type} sharing`
                    : `${property.bhk} BHK`}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-slate-50">
                <p className="text-[11px] text-slate-500">Available From</p>
                <p className="text-sm font-bold text-slate-900">{property.available_from}</p>
              </div>
            </div>

            {/* Hostel / PG Specific Box */}
            {(property.property_type === 'pg' || property.property_type === 'hostel') && (
              <div className="p-4 rounded-2xl bg-purple-50 border border-purple-100 grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div className="flex items-start gap-2">
                  <BedDouble className="w-4 h-4 text-purple-700 mt-0.5" />
                  <div>
                    <p className="text-[11px] text-purple-700">Open Beds</p>
                    <p className="text-sm font-bold text-slate-900">{property.beds_available ?? '—'} / {property.total_beds ?? '—'}</p>
                  </div>
                </div>
                <div className="flex items-start gap-2">
                  <Utensils className="w-4 h-4 text-purple-700 mt-0.5" />
                  <div>
                    <p className="text-[11px] text-purple-700">Meals</p>
                    <p className="text-sm font-bold text-slate-900">{property.meals_included ? 'Included' : 'Not Included'}</p>
                  </div>
                </div>
                <div>
                  <p className="text-[11px] text-purple-700">Gender Preference</p>
                  <p className="text-sm font-bold text-slate-900 capitalize">{property.gender_preference || 'Any'}</p>
                </div>
                <div className="flex items-start gap-2">
                  <Clock className="w-4 h-4 text-purple-700 mt-0.5" />
                  <div>
                    <p className="text-[11px] text-purple-700">Gate / Curfew</p>
                    <p className="text-sm font-bold text-slate-900">{property.curfew_time || 'Flexible'}</p>
                  </div>
                </div>
              </div>
            )}

            {/* Lease Specific Box */}
            {property.property_type === 'lease' && (
              <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div className="flex items-start gap-2">
                  <FileSignature className="w-4 h-4 text-amber-700 mt-0.5" />
                  <div>
                    <p className="text-[11px] text-amber-700">Lease Type</p>
                    <p className="text-sm font-bold text-slate-900 capitalize">{(property.lease_type || 'Lease').replace('_', ' ')}</p>
                  </div>
                </div>
                <div>
                  <p className="text-[11px] text-amber-700">Duration</p>
                  <p className="text-sm font-bold text-slate-900">{property.lease_duration_months || 24} months</p>
                </div>
                <div>
                  <p className="text-[11px] text-amber-700">Lock-in Period</p>
                  <p className="text-sm font-bold text-slate-900">{property.lock_in_months ?? 12} months</p>
                </div>
                <div>
                  <p className="text-[11px] text-amber-700">Lump-Sum Lease Option</p>
                  <p className="text-sm font-bold text-slate-900">{property.lease_amount ? formatINR(property.lease_amount) : 'Monthly'}</p>
                </div>
              </div>
            )}

            {/* Description & Amenities */}
            <div>
              <h2 className="font-bold text-slate-900 mb-2">About this property</h2>
              <p className="text-sm text-slate-600 leading-relaxed whitespace-pre-line">{property.description}</p>
            </div>
            <div>
              <h2 className="font-bold text-slate-900 mb-2.5">Amenities</h2>
              <div className="flex flex-wrap gap-2">
                {property.amenities.map((a) => (
                  <span key={a} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 text-xs font-semibold text-slate-700">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> {a}
                  </span>
                ))}
              </div>
            </div>
          </div>

          {/* Interactive Map + Google Maps Location Section */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-extrabold text-slate-900">Exact Location & Google Maps</h2>
              <a
                href={property.google_directions_url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs font-bold text-brand-700 hover:underline inline-flex items-center gap-1"
              >
                Get Route Directions <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
            <MapPanel
              center={[property.lat, property.lng]}
              zoom={15}
              heightClass="h-[360px]"
              singleLocationAddress={`${property.address}, ${property.locality}`}
            />
          </div>

          {/* Fair Rent Gauge */}
          {property.rent_estimate && (
            <FairRentGauge
              askingRent={property.rent}
              predictedRent={property.rent_estimate.predicted_rent}
              rangeLow={property.rent_estimate.range_low}
              rangeHigh={property.rent_estimate.range_high}
              label={property.rent_estimate.label}
              modelVersion={property.rent_estimate.model_version}
            />
          )}

          {/* Ratings & Reviews Section */}
          <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-card space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-xl font-extrabold text-slate-900">Tenant Ratings & Reviews</h2>
                <p className="text-xs text-slate-500 mt-0.5">Verified community feedback stored in SQLite</p>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-4xl font-extrabold text-slate-900">{ratingsData.average.toFixed(1)}</span>
                <div>
                  <div className="flex items-center gap-0.5">
                    {[1, 2, 3, 4, 5].map((s) => (
                      <Star key={s} className={`w-4 h-4 ${s <= Math.round(ratingsData.average) ? 'fill-amber-400 text-amber-400' : 'text-slate-300'}`} />
                    ))}
                  </div>
                  <p className="text-xs text-slate-500">{ratingsData.count} rating{ratingsData.count !== 1 ? 's' : ''}</p>
                </div>
              </div>
            </div>

            {/* Submit Review Form */}
            <form onSubmit={handleSubmitRating} className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <span className="text-xs font-bold text-slate-800">Rate this property</span>
                <div className="flex items-center gap-1">
                  {[1, 2, 3, 4, 5].map((s) => (
                    <button key={s} type="button" onClick={() => setMyRating(s)} aria-label={`Rate ${s} stars`}>
                      <Star className={`w-6 h-6 transition-transform hover:scale-110 ${s <= myRating ? 'fill-amber-400 text-amber-400' : 'text-slate-300'}`} />
                    </button>
                  ))}
                </div>
              </div>
              <input
                value={myReviewTitle}
                onChange={(e) => setMyReviewTitle(e.target.value)}
                placeholder="Review headline (optional)"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm focus:ring-2 focus:ring-brand-500 focus:outline-none"
              />
              <textarea
                required
                rows={2}
                value={myReviewText}
                onChange={(e) => setMyReviewText(e.target.value)}
                placeholder="Share your visit experience, neighborhood safety, owner responsiveness…"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm focus:ring-2 focus:ring-brand-500 focus:outline-none"
              />
              <button type="submit" className="px-4 py-2 rounded-xl bg-brand-600 text-white text-xs font-bold hover:bg-brand-700">
                Submit Rating & Review
              </button>
            </form>

            {/* Reviews List */}
            <div className="space-y-4">
              {ratingsData.reviews.length === 0 ? (
                <p className="text-sm text-slate-500 text-center py-4">No reviews yet. Be the first to rate this property!</p>
              ) : (
                ratingsData.reviews.map((rev) => (
                  <div key={rev.id} className="p-4 rounded-2xl border border-slate-100 bg-white space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-bold text-slate-900">{rev.user_name}</p>
                        {rev.title && <p className="text-xs font-semibold text-slate-700 mt-0.5">{rev.title}</p>}
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        {[1, 2, 3, 4, 5].map((s) => (
                          <Star key={s} className={`w-3.5 h-3.5 ${s <= rev.rating ? 'fill-amber-400 text-amber-400' : 'text-slate-200'}`} />
                        ))}
                      </div>
                    </div>
                    <p className="text-sm text-slate-600">{rev.review_text}</p>
                    {rev.owner_reply && (
                      <div className="mt-2 p-3 rounded-xl bg-blue-50 border border-blue-100 text-xs text-slate-700">
                        <strong className="text-brand-800">Owner reply:</strong> {rev.owner_reply}
                      </div>
                    )}
                    {!rev.owner_reply && user && (user.id === property.owner_id || user.role === 'admin') && (
                      <div className="flex gap-2 pt-1">
                        <input
                          value={replyTexts[rev.id] || ''}
                          onChange={(e) => setReplyTexts((p) => ({ ...p, [rev.id]: e.target.value }))}
                          placeholder="Write an owner reply…"
                          className="flex-1 px-3 py-1.5 rounded-lg border border-slate-200 text-xs"
                        />
                        <button
                          onClick={() => handleOwnerReply(rev.id)}
                          className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold"
                        >
                          Reply
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Public Comments / Q&A Section */}
          <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-card space-y-5">
            <div>
              <h2 className="text-xl font-extrabold text-slate-900">Comments & Public Q&A</h2>
              <p className="text-xs text-slate-500 mt-0.5">Ask public questions about amenities, water, parking, meals, or lease rules.</p>
            </div>

            <form onSubmit={(e) => handlePostComment(e)} className="flex gap-2">
              <input
                value={commentBody}
                onChange={(e) => setCommentBody(e.target.value)}
                placeholder="Ask a question or post a comment…"
                className="flex-1 px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-brand-500 focus:outline-none"
              />
              <button type="submit" className="px-4 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-sm font-bold inline-flex items-center gap-1.5">
                <Send className="w-4 h-4" /> Post
              </button>
            </form>

            <div className="space-y-3">
              {comments.length === 0 ? (
                <p className="text-sm text-slate-500 text-center py-4">No comments yet. Start the conversation!</p>
              ) : (
                comments.map((c) => (
                  <div key={c.id} className="p-4 rounded-2xl bg-slate-50 border border-slate-100 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-slate-900">{c.user_name}</span>
                        <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${c.user_role === 'owner' ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'}`}>
                          {c.user_role}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => setReplyToComment(replyToComment === c.id ? null : c.id)}
                          className="text-xs font-semibold text-brand-700 inline-flex items-center gap-1 hover:underline"
                        >
                          <Reply className="w-3 h-3" /> Reply
                        </button>
                        {user && (user.id === c.user_id || user.role === 'admin') && (
                          <button onClick={() => handleDeleteComment(c.id)} className="text-slate-400 hover:text-red-600" aria-label="Delete comment">
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="text-sm text-slate-700">{c.body}</p>

                    {/* Replies */}
                    {c.replies && c.replies.length > 0 && (
                      <div className="pl-4 border-l-2 border-brand-200 space-y-2 pt-2">
                        {c.replies.map((r: any) => (
                          <div key={r.id} className="bg-white rounded-xl p-2.5 border border-slate-100">
                            <div className="flex items-center gap-2 mb-0.5">
                              <span className="text-xs font-bold text-slate-900">{r.user_name}</span>
                              <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700">{r.user_role}</span>
                            </div>
                            <p className="text-xs text-slate-700">{r.body}</p>
                          </div>
                        ))}
                      </div>
                    )}

                    {replyToComment === c.id && (
                      <form onSubmit={(e) => handlePostComment(e, c.id)} className="flex gap-2 pt-2">
                        <input
                          value={replyBody}
                          onChange={(e) => setReplyBody(e.target.value)}
                          placeholder="Write a reply…"
                          className="flex-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                        />
                        <button type="submit" className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold">
                          Reply
                        </button>
                      </form>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* RIGHT SIDEBAR */}
        <div className="space-y-5 lg:sticky lg:top-24">
          {/* Owner Card & Direct Chat CTA */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-card space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-brand-600 text-white font-extrabold text-lg flex items-center justify-center">
                {property.owner?.name?.charAt(0) || 'O'}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <p className="font-bold text-slate-900 truncate">{property.owner?.name}</p>
                  {property.owner?.verified && <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />}
                </div>
                <p className="text-xs text-slate-500">
                  {property.owner?.company_name || 'Direct Owner'} · {property.owner?.response_rate || 95}% reply rate
                </p>
              </div>
            </div>

            {property.owner?.contact_revealed && (property.owner.mobile || property.owner.email) && (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 space-y-1 text-xs">
                <p className="font-bold text-emerald-800">Contact Unlocked</p>
                {property.owner.mobile && <p className="flex items-center gap-1.5 text-slate-700"><Phone className="w-3.5 h-3.5" /> {property.owner.mobile}</p>}
                {property.owner.email && <p className="flex items-center gap-1.5 text-slate-700"><Mail className="w-3.5 h-3.5" /> {property.owner.email}</p>}
              </div>
            )}

            <button
              onClick={handleStartChat}
              className="w-full py-3 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-sm font-bold flex items-center justify-center gap-2 shadow-sm transition-colors"
            >
              <MessageSquare className="w-4 h-4" /> Chat with Owner
            </button>

            <button
              onClick={() => requireAuthOrRedirect() && setShowEnquiryForm((v) => !v)}
              className="w-full py-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-800 text-sm font-semibold"
            >
              {property.owner?.contact_revealed ? 'Send Another Enquiry' : 'Send Enquiry & Unlock Contact'}
            </button>

            {showEnquiryForm && (
              <form onSubmit={handleSendEnquiry} className="space-y-2.5 pt-2 border-t border-slate-100">
                <textarea
                  required
                  rows={2}
                  value={enqMessage}
                  onChange={(e) => setEnqMessage(e.target.value)}
                  placeholder="Move-in date, family/solo details…"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                />
                <input
                  value={enqTime}
                  onChange={(e) => setEnqTime(e.target.value)}
                  placeholder="Preferred call time"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
                />
                <button type="submit" className="w-full py-2 rounded-xl bg-slate-900 text-white text-xs font-bold">
                  Submit Enquiry
                </button>
              </form>
            )}
          </div>

          {/* Book House Tour Card */}
          <form onSubmit={handleBookTour} className="bg-white rounded-2xl border border-slate-200 p-5 shadow-card space-y-3">
            <div className="flex items-center gap-2">
              <Calendar className="w-5 h-5 text-brand-600" />
              <h3 className="font-bold text-slate-900 text-sm">Schedule a House Tour</h3>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {(['in_person', 'video_call'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTourType(t)}
                  className={`py-2 rounded-xl text-xs font-bold border ${tourType === t ? 'bg-brand-50 border-brand-600 text-brand-700' : 'border-slate-200 text-slate-600'}`}
                >
                  {t === 'in_person' ? 'In-Person Visit' : 'Live Video Tour'}
                </button>
              ))}
            </div>
            <input
              type="date"
              required
              value={tourDate}
              onChange={(e) => setTourDate(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
            />
            <select
              value={tourSlot}
              onChange={(e) => setTourSlot(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs bg-white"
            >
              <option>10:30 AM - 11:00 AM</option>
              <option>12:00 PM - 12:30 PM</option>
              <option>03:00 PM - 03:30 PM</option>
              <option>05:00 PM - 05:30 PM</option>
              <option>06:30 PM - 07:00 PM</option>
            </select>
            <input
              value={tourNotes}
              onChange={(e) => setTourNotes(e.target.value)}
              placeholder="Optional note for owner…"
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
            />
            <button type="submit" className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold">
              Book Free House Tour
            </button>
          </form>

          {/* Transparent Trust Score */}
          {property.trust && (
            <TrustScoreMeter
              score={property.trust.score}
              explanation={property.trust.explanation}
              factors={property.trust.factors}
              defaultExpanded={true}
            />
          )}

          {/* Live QR Code Card */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-card space-y-3 text-center">
            <div className="flex items-center justify-center gap-2 text-sm font-bold text-slate-900">
              <QrCode className="w-4 h-4 text-brand-600" /> Live Verification QR
            </div>
            {qrSvg ? (
              <div className="mx-auto w-36 h-36 p-2 bg-white border border-slate-200 rounded-xl" dangerouslySetInnerHTML={{ __html: qrSvg }} />
            ) : (
              <div className="mx-auto w-36 h-36 bg-slate-100 rounded-xl animate-pulse" />
            )}
            <p className="text-[11px] text-slate-500">Scan to verify live availability & trust status.</p>
            <div className="flex gap-2 justify-center">
              <a
                href={`/api/v1/properties/${property.id}/qr?format=png`}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-800"
              >
                <Download className="w-3.5 h-3.5" /> PNG
              </a>
              {property.qr?.public_token && (
                <Link
                  to={`/p/${property.qr.public_token}`}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-brand-50 hover:bg-brand-100 text-xs font-semibold text-brand-700"
                >
                  Open Live QR Page
                </Link>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Report Modal */}
      {reportOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form onSubmit={handleSubmitReport} className="bg-white rounded-2xl max-w-md w-full p-6 shadow-elevated space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900 flex items-center gap-2"><Flag className="w-4 h-4 text-red-600" /> Report Listing</h3>
              <button type="button" onClick={() => setReportOpen(false)}><X className="w-4 h-4 text-slate-400" /></button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Reason</label>
              <select
                value={reportReason}
                onChange={(e) => setReportReason(e.target.value as any)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
              >
                <option value="fake">Fake or misleading listing</option>
                <option value="already_rented">Already rented / unavailable</option>
                <option value="wrong_details">Wrong price or details</option>
                <option value="broker">Broker posing as owner</option>
                <option value="other">Other issue</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Details</label>
              <textarea
                rows={3}
                value={reportNotes}
                onChange={(e) => setReportNotes(e.target.value)}
                placeholder="Share helpful details for our moderation team…"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setReportOpen(false)} className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold">Cancel</button>
              <button type="submit" className="px-4 py-2 rounded-xl bg-red-600 text-white text-xs font-bold hover:bg-red-700">Submit Report</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
