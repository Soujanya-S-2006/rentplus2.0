import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Save, Upload, FileText, ArrowLeft, ShieldCheck, AlertTriangle } from 'lucide-react';
import { api, getApiError } from '../api/client';
import { useToast } from '../context/ToastContext';
import MapPanel from '../components/MapPanel';

const COMMON_AMENITIES = [
  'WiFi', 'Parking', 'Lift', 'Power Backup', 'Security', 'CCTV', 'Balcony',
  'Modular Kitchen', 'RO Water', 'AC', 'Washing Machine', 'Meals Included',
  'Housekeeping', 'Laundry', 'Study Desk', 'Gym', 'Pool', 'Pet Friendly',
];

export default function PropertyFormPage() {
  const { id } = useParams<{ id: string }>();
  const isEdit = Boolean(id);
  const navigate = useNavigate();
  const toast = useToast();

  const [version, setVersion] = useState(1);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [propertyType, setPropertyType] = useState<'house' | 'apartment' | 'villa' | 'studio' | 'hostel' | 'pg' | 'lease'>('apartment');
  const [bhk, setBhk] = useState(2);
  const [areaSqft, setAreaSqft] = useState(1100);
  const [floor, setFloor] = useState(2);
  const [totalFloors, setTotalFloors] = useState(5);
  const [furnishing, setFurnishing] = useState<'furnished' | 'semi_furnished' | 'unfurnished'>('semi_furnished');
  const [amenities, setAmenities] = useState<string[]>(['WiFi', 'Parking', 'Power Backup']);
  const [rent, setRent] = useState(25000);
  const [deposit, setDeposit] = useState(100000);
  const [maintenanceFee, setMaintenanceFee] = useState(0);
  const [address, setAddress] = useState('');
  const [locality, setLocality] = useState('Indiranagar');
  const [city, setCity] = useState('Bengaluru');
  const [pincode, setPincode] = useState('560038');
  const [lat, setLat] = useState(12.9719);
  const [lng, setLng] = useState(77.6412);
  const [availableFrom, setAvailableFrom] = useState('2027-01-01');
  const [videoTourUrl, setVideoTourUrl] = useState('');

  // Hostel / PG
  const [sharingType, setSharingType] = useState<'entire' | 'single' | 'double' | 'triple' | 'dorm'>('double');
  const [genderPreference, setGenderPreference] = useState<'any' | 'male' | 'female' | 'coed'>('coed');
  const [mealsIncluded, setMealsIncluded] = useState(true);
  const [curfewTime, setCurfewTime] = useState('No curfew');
  const [bedsAvailable, setBedsAvailable] = useState(4);
  const [totalBeds, setTotalBeds] = useState(20);

  // Lease
  const [leaseType, setLeaseType] = useState<'residential_lease' | 'commercial_lease' | 'short_term_lease'>('residential_lease');
  const [leaseDurationMonths, setLeaseDurationMonths] = useState(24);
  const [lockInMonths, setLockInMonths] = useState(12);
  const [leaseAmount, setLeaseAmount] = useState(1200000);

  // Uploads
  const [photoFiles, setPhotoFiles] = useState<File[]>([]);
  const [photoRoomLabel, setPhotoRoomLabel] = useState('Living Room');
  const [docFile, setDocFile] = useState<File | null>(null);
  const [docType, setDocType] = useState<'tax_receipt' | 'sale_deed' | 'electricity_bill' | 'lease_agreement' | 'authorization_letter'>('tax_receipt');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!id) return;
    api.get(`/properties/${id}`).then((res) => {
      const p = res.data.data;
      setVersion(p.version || 1);
      setTitle(p.title);
      setDescription(p.description);
      setPropertyType(p.property_type);
      setBhk(p.bhk);
      setAreaSqft(p.area_sqft);
      setFloor(p.floor);
      setTotalFloors(p.total_floors);
      setFurnishing(p.furnishing);
      setAmenities(p.amenities || []);
      setRent(p.rent);
      setDeposit(p.deposit);
      setMaintenanceFee(p.maintenance_fee || 0);
      setAddress(p.address);
      setLocality(p.locality);
      setCity(p.city);
      setPincode(p.pincode);
      setLat(p.lat);
      setLng(p.lng);
      setAvailableFrom(p.available_from);
      setVideoTourUrl(p.video_tour_url || '');
      if (p.sharing_type) setSharingType(p.sharing_type);
      if (p.gender_preference) setGenderPreference(p.gender_preference);
      setMealsIncluded(Boolean(p.meals_included));
      if (p.curfew_time) setCurfewTime(p.curfew_time);
      if (p.beds_available !== null && p.beds_available !== undefined) setBedsAvailable(p.beds_available);
      if (p.total_beds !== null && p.total_beds !== undefined) setTotalBeds(p.total_beds);
      if (p.lease_type) setLeaseType(p.lease_type);
      if (p.lease_duration_months) setLeaseDurationMonths(p.lease_duration_months);
      if (p.lock_in_months !== null && p.lock_in_months !== undefined) setLockInMonths(p.lock_in_months);
      if (p.lease_amount) setLeaseAmount(p.lease_amount);
    }).catch((err) => toast.error(getApiError(err)));
  }, [id]);

  const toggleAmenity = (a: string) => {
    setAmenities((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const handleSave = async (submitForReview: boolean) => {
    setSaving(true);
    try {
      const payload: any = {
        title,
        description,
        property_type: propertyType,
        listing_mode: propertyType === 'lease' ? 'lease' : propertyType === 'pg' || propertyType === 'hostel' ? 'sharing' : 'rent',
        bhk: Number(bhk),
        area_sqft: Number(areaSqft),
        floor: Number(floor),
        total_floors: Number(totalFloors),
        furnishing,
        amenities,
        rent: Number(rent),
        deposit: Number(deposit),
        maintenance_fee: Number(maintenanceFee),
        address,
        locality,
        city,
        pincode,
        lat: Number(lat),
        lng: Number(lng),
        available_from: availableFrom,
        video_tour_url: videoTourUrl || null,
        sharing_type: propertyType === 'pg' || propertyType === 'hostel' ? sharingType : 'entire',
        gender_preference: propertyType === 'pg' || propertyType === 'hostel' ? genderPreference : 'any',
        meals_included: propertyType === 'pg' || propertyType === 'hostel' ? mealsIncluded : false,
        curfew_time: propertyType === 'pg' || propertyType === 'hostel' ? curfewTime : null,
        beds_available: propertyType === 'pg' || propertyType === 'hostel' ? Number(bedsAvailable) : null,
        total_beds: propertyType === 'pg' || propertyType === 'hostel' ? Number(totalBeds) : null,
        lease_type: propertyType === 'lease' ? leaseType : null,
        lease_duration_months: propertyType === 'lease' ? Number(leaseDurationMonths) : null,
        lock_in_months: propertyType === 'lease' ? Number(lockInMonths) : null,
        lease_amount: propertyType === 'lease' ? Number(leaseAmount) : null,
      };

      let targetId = id;
      if (isEdit && id) {
        await api.patch(`/properties/${id}`, { ...payload, version });
      } else {
        const res = await api.post('/properties', payload);
        targetId = res.data.data.id;
      }

      if (targetId && photoFiles.length > 0) {
        const fd = new FormData();
        photoFiles.forEach((f) => fd.append('images', f));
        fd.append('room_label', photoRoomLabel);
        await api.post(`/properties/${targetId}/images`, fd);
      }

      if (targetId && docFile) {
        const dfd = new FormData();
        dfd.append('document', docFile);
        dfd.append('doc_type', docType);
        await api.post(`/properties/${targetId}/ownership-documents`, dfd);
      }

      if (targetId && submitForReview) {
        const subRes = await api.post(`/properties/${targetId}/submit`);
        toast.success(subRes.data.data.message || `Submitted for admin review (${subRes.data.data.status}).`);
      } else {
        toast.success(isEdit ? 'Property updated! Material edits require admin re-approval.' : 'Draft saved! Your listing is not public until approved by an administrator.');
      }
      navigate('/owner/dashboard');
    } catch (err) {
      toast.error(getApiError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex items-center gap-3">
        <button onClick={() => navigate('/owner/dashboard')} className="p-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50">
          <ArrowLeft className="w-4 h-4" />
        </button>
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900">{isEdit ? 'Edit Listing' : 'Create Property Listing'}</h1>
          <p className="text-sm text-slate-500">Supports Houses, Apartments, Villas, Studios, Hostels, PGs & Lease properties.</p>
        </div>
      </div>

      <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2.5">
        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
        <p>
          Saving creates a private <strong>DRAFT</strong>. Only an administrator can approve a listing for public visibility, and only after your owner KYC is <strong>VERIFIED</strong>.
          Editing material fields of an approved listing returns it to the admin approval queue.
        </p>
      </div>

      <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-card space-y-6">
        {/* Core Info */}
        <div className="grid sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">Listing Title *</label>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Sunlit 2BHK Apartment or Modern Women’s PG" className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Property Category *</label>
            <select value={propertyType} onChange={(e) => setPropertyType(e.target.value as any)} className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm bg-white">
              <option value="house">Independent House</option>
              <option value="apartment">Apartment / Flat</option>
              <option value="villa">Villa</option>
              <option value="studio">Studio</option>
              <option value="pg">PG / Co-Living</option>
              <option value="hostel">Hostel</option>
              <option value="lease">Lease Property (Residential / Commercial)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Furnishing</label>
            <select value={furnishing} onChange={(e) => setFurnishing(e.target.value as any)} className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm bg-white">
              <option value="furnished">Furnished</option>
              <option value="semi_furnished">Semi-Furnished</option>
              <option value="unfurnished">Unfurnished</option>
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">Description * (min 20 chars)</label>
            <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Describe natural light, metro access, rules, neighborhood, and highlights…" className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm" />
          </div>
        </div>

        {/* Category-specific sections */}
        {(propertyType === 'pg' || propertyType === 'hostel') && (
          <div className="p-4 rounded-2xl bg-purple-50 border border-purple-200 grid sm:grid-cols-3 gap-4">
            <p className="sm:col-span-3 text-xs font-bold uppercase tracking-wider text-purple-800">Hostel / PG Details</p>
            <div>
              <label className="block text-xs font-semibold mb-1">Sharing Type</label>
              <select value={sharingType} onChange={(e) => setSharingType(e.target.value as any)} className="w-full px-3 py-2 rounded-xl border border-purple-200 bg-white text-sm">
                <option value="single">Single Room</option>
                <option value="double">Double Sharing</option>
                <option value="triple">Triple Sharing</option>
                <option value="dorm">Dormitory</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Gender Preference</label>
              <select value={genderPreference} onChange={(e) => setGenderPreference(e.target.value as any)} className="w-full px-3 py-2 rounded-xl border border-purple-200 bg-white text-sm">
                <option value="coed">Co-Ed</option>
                <option value="female">Women Only</option>
                <option value="male">Men Only</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Gate / Curfew Time</label>
              <input value={curfewTime} onChange={(e) => setCurfewTime(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-purple-200 bg-white text-sm" />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Open Beds Available</label>
              <input type="number" value={bedsAvailable} onChange={(e) => setBedsAvailable(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl border border-purple-200 bg-white text-sm" />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Total Beds</label>
              <input type="number" value={totalBeds} onChange={(e) => setTotalBeds(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl border border-purple-200 bg-white text-sm" />
            </div>
            <label className="flex items-center gap-2 text-xs font-semibold mt-5">
              <input type="checkbox" checked={mealsIncluded} onChange={(e) => setMealsIncluded(e.target.checked)} className="rounded text-purple-600" />
              Meals Included
            </label>
          </div>
        )}

        {propertyType === 'lease' && (
          <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 grid sm:grid-cols-2 gap-4">
            <p className="sm:col-span-2 text-xs font-bold uppercase tracking-wider text-amber-800">Lease Availability Terms</p>
            <div>
              <label className="block text-xs font-semibold mb-1">Lease Type</label>
              <select value={leaseType} onChange={(e) => setLeaseType(e.target.value as any)} className="w-full px-3 py-2 rounded-xl border border-amber-200 bg-white text-sm">
                <option value="residential_lease">Residential Lease</option>
                <option value="commercial_lease">Commercial / Office Lease</option>
                <option value="short_term_lease">Short-Term Lease</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Lump-Sum Lease Amount (₹)</label>
              <input type="number" value={leaseAmount} onChange={(e) => setLeaseAmount(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl border border-amber-200 bg-white text-sm" />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Lease Duration (months)</label>
              <input type="number" value={leaseDurationMonths} onChange={(e) => setLeaseDurationMonths(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl border border-amber-200 bg-white text-sm" />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Lock-in Period (months)</label>
              <input type="number" value={lockInMonths} onChange={(e) => setLockInMonths(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl border border-amber-200 bg-white text-sm" />
            </div>
          </div>
        )}

        {/* Pricing & Specs */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Monthly Rent (₹) *</label>
            <input type="number" value={rent} onChange={(e) => setRent(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Deposit (₹)</label>
            <input type="number" value={deposit} onChange={(e) => setDeposit(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">BHK</label>
            <input type="number" min={1} max={10} value={bhk} onChange={(e) => setBhk(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Area (sq ft) *</label>
            <input type="number" value={areaSqft} onChange={(e) => setAreaSqft(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Floor</label>
            <input type="number" value={floor} onChange={(e) => setFloor(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Total Floors</label>
            <input type="number" value={totalFloors} onChange={(e) => setTotalFloors(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Maintenance (₹/mo)</label>
            <input type="number" value={maintenanceFee} onChange={(e) => setMaintenanceFee(Number(e.target.value))} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Available From</label>
            <input type="date" value={availableFrom} onChange={(e) => setAvailableFrom(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
          </div>
        </div>

        {/* Amenities */}
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-2">Amenities</label>
          <div className="flex flex-wrap gap-2">
            {COMMON_AMENITIES.map((a) => (
              <button
                key={a}
                type="button"
                onClick={() => toggleAmenity(a)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                  amenities.includes(a) ? 'bg-brand-600 text-white border-brand-600' : 'bg-white text-slate-600 border-slate-200'
                }`}
              >
                {a}
              </button>
            ))}
          </div>
        </div>

        {/* Location & Interactive Map Pin Picker */}
        <div className="space-y-3">
          <h3 className="font-bold text-slate-900 text-sm">Location & Google Maps Pin</h3>
          <div className="grid sm:grid-cols-3 gap-3">
            <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Street address, landmark *" className="sm:col-span-2 px-3 py-2 rounded-xl border border-slate-300 text-sm" />
            <input value={pincode} onChange={(e) => setPincode(e.target.value)} placeholder="Pincode (6 digits)" maxLength={6} className="px-3 py-2 rounded-xl border border-slate-300 text-sm" />
            <input value={locality} onChange={(e) => setLocality(e.target.value)} placeholder="Locality *" className="px-3 py-2 rounded-xl border border-slate-300 text-sm" />
            <input value={city} onChange={(e) => setCity(e.target.value)} placeholder="City" className="px-3 py-2 rounded-xl border border-slate-300 text-sm" />
            <input value={videoTourUrl} onChange={(e) => setVideoTourUrl(e.target.value)} placeholder="Video Tour embed URL (optional)" className="px-3 py-2 rounded-xl border border-slate-300 text-sm" />
          </div>
          <MapPanel
            center={[lat, lng]}
            zoom={13}
            heightClass="h-[280px]"
            pickerMode={true}
            onPickLocation={(newLat, newLng) => { setLat(newLat); setLng(newLng); }}
          />
        </div>

        {/* Photos & Ownership Proof Upload */}
        <div className="grid md:grid-cols-2 gap-4">
          <div className="p-4 rounded-2xl border border-dashed border-slate-300 bg-slate-50 space-y-2">
            <p className="text-xs font-bold text-slate-800 flex items-center gap-1.5"><Upload className="w-4 h-4 text-brand-600" /> Upload House Photos (JPEG/PNG/WebP)</p>
            <input
              type="text"
              value={photoRoomLabel}
              onChange={(e) => setPhotoRoomLabel(e.target.value)}
              placeholder="Room label (e.g. Bedroom, Kitchen)"
              className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
            />
            <input
              type="file"
              multiple
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => setPhotoFiles(Array.from(e.target.files || []))}
              className="text-xs w-full"
            />
            {photoFiles.length > 0 && <p className="text-[11px] text-emerald-700 font-semibold">{photoFiles.length} file(s) selected</p>}
          </div>

          <div className="p-4 rounded-2xl border border-dashed border-slate-300 bg-slate-50 space-y-2">
            <p className="text-xs font-bold text-slate-800 flex items-center gap-1.5"><FileText className="w-4 h-4 text-amber-600" /> Ownership Proof (Private Storage)</p>
            <select value={docType} onChange={(e) => setDocType(e.target.value as any)} className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs">
              <option value="tax_receipt">Property Tax Receipt</option>
              <option value="sale_deed">Sale Deed</option>
              <option value="electricity_bill">Electricity Bill</option>
              <option value="lease_agreement">Lease Authorization</option>
              <option value="authorization_letter">Rental Authorization Letter</option>
            </select>
            <input
              type="file"
              accept=".pdf,.jpg,.jpeg,.png,.txt"
              onChange={(e) => setDocFile(e.target.files?.[0] || null)}
              className="text-xs w-full"
            />
            {docFile && <p className="text-[11px] text-emerald-700 font-semibold">{docFile.name}</p>}
          </div>
        </div>

        {/* Submit Actions */}
        <div className="flex flex-wrap justify-end gap-3 pt-4 border-t border-slate-100">
          <button
            type="button"
            disabled={saving}
            onClick={() => handleSave(false)}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-sm font-bold text-slate-800 disabled:opacity-50"
          >
            <Save className="w-4 h-4" /> Save Draft
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => handleSave(true)}
            className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-sm font-bold shadow-sm disabled:opacity-50"
          >
            <ShieldCheck className="w-4 h-4" /> {saving ? 'Saving & Submitting…' : 'Save & Submit for Admin Review'}
          </button>
        </div>
      </div>
    </div>
  );
}
