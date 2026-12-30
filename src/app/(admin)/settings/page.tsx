'use client';

import { useState, useEffect, useRef } from 'react';
import PageHeader from '@/components/ui/PageHeader';
import { useSession } from 'next-auth/react';
import toast from 'react-hot-toast';
import { validateUrl } from '@/lib/validation';
import FieldError from '@/components/ui/FieldError';
import { useYear } from '@/contexts/YearContext';
import {
  HiOutlineCog6Tooth,
  HiOutlineArrowPath,
  HiOutlineCheckCircle,
  HiOutlineXCircle,
  HiOutlineGlobeAlt,
  HiOutlineCreditCard,
  HiOutlineUserGroup,
  HiOutlineCalendarDays,
  HiOutlineEnvelope,
  HiOutlinePlus,
  HiOutlineTrash,
  HiOutlinePhoto,
} from 'react-icons/hi2';
import { FaSquare, FaPaypal, FaCcVisa, FaCcMastercard, FaCcAmex } from 'react-icons/fa6';

const CATEGORY_BG_COLORS: { value: string; label: string; preview: string }[] = [
  { value: '', label: 'Default (Slate)', preview: 'bg-gradient-to-br from-slate-700 via-slate-800 to-slate-900' },
  { value: 'purple', label: 'Purple', preview: 'bg-gradient-to-br from-violet-600 via-purple-600 to-fuchsia-600' },
  { value: 'blue', label: 'Blue', preview: 'bg-gradient-to-br from-blue-600 via-blue-700 to-indigo-800' },
  { value: 'teal', label: 'Teal', preview: 'bg-gradient-to-br from-teal-600 via-teal-700 to-cyan-800' },
  { value: 'emerald', label: 'Emerald', preview: 'bg-gradient-to-br from-emerald-600 via-emerald-700 to-green-800' },
  { value: 'rose', label: 'Rose', preview: 'bg-gradient-to-br from-rose-500 via-rose-600 to-pink-700' },
  { value: 'amber', label: 'Amber', preview: 'bg-gradient-to-br from-amber-600 via-orange-600 to-orange-700' },
  { value: 'indigo', label: 'Indigo', preview: 'bg-gradient-to-br from-indigo-600 via-indigo-700 to-violet-800' },
  { value: 'cyan', label: 'Cyan', preview: 'bg-gradient-to-br from-cyan-600 via-cyan-700 to-sky-800' },
];

export default function SettingsPage() {
  const { data: session } = useSession();
  const { year, setYear } = useYear();
  const [selectedYear, setSelectedYear] = useState(year);
  const [testingSquare, setTestingSquare] = useState(false);
  const [testingPayPal, setTestingPayPal] = useState(false);
  const [squareStatus, setSquareStatus] = useState<boolean | null>(null);
  const [paypalStatus, setPaypalStatus] = useState<boolean | null>(null);

  // Sync transactions state
  const [syncing, setSyncing] = useState(false);
  const [syncSource, setSyncSource] = useState<'Square' | 'PayPal'>('Square');
  const [syncStartDate, setSyncStartDate] = useState(() => {
    const d = new Date();
    d.setMonth(d.getMonth() - 1);
    return d.toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
  });
  const [syncEndDate, setSyncEndDate] = useState(new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' }));
  const [showSyncModal, setShowSyncModal] = useState(false);
  const [showRolloverModal, setShowRolloverModal] = useState(false);
  const [rolloverPreview, setRolloverPreview] = useState<{
    year: number;
    alreadyRan: { year: number; ranAt: string; ranBy: string; count: number } | null;
    eligible: { id: string; name: string; email: string; status: string; membershipType: string }[];
  } | null>(null);
  const [rolloverLoading, setRolloverLoading] = useState(false);
  const [rolloverRunning, setRolloverRunning] = useState(false);

  // Social media links state
  const [socialLinks, setSocialLinks] = useState({
    instagram: '',
    facebook: '',
    linkedin: '',
    youtube: '',
  });
  const [fieldErrors, setFieldErrors] = useState<Record<string, string | null>>({});
  const [savingSocial, setSavingSocial] = useState(false);

  // Fee settings state
  const [feeSettings, setFeeSettings] = useState({
    squareFeePercent: '',
    squareFeeFixed: '',
    paypalFeePercent: '',
    paypalFeeFixed: '',
    zelleEmail: '',
    zellePhone: '',
  });
  const [savingFees, setSavingFees] = useState(false);

  // Membership settings state
  const [membershipTypes, setMembershipTypes] = useState<{ name: string; price: string }[]>([]);
  const [requiredApprovals, setRequiredApprovals] = useState('3');
  const [savingMembership, setSavingMembership] = useState(false);

  // Email categories state
  const [emailCategories, setEmailCategories] = useState<{ name: string; email: string; logoUrl?: string; bgColor?: string }[]>([]);
  const [savingCategories, setSavingCategories] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState<number | null>(null);

  // Snapshot of loaded values to detect changes
  const initialSocialLinks = useRef({ instagram: '', facebook: '', linkedin: '', youtube: '' });
  const initialFeeSettings = useRef({ squareFeePercent: '', squareFeeFixed: '', paypalFeePercent: '', paypalFeeFixed: '', zelleEmail: '', zellePhone: '' });
  const initialMembershipTypes = useRef<{ name: string; price: string }[]>([]);
  const initialRequiredApprovals = useRef('3');
  const initialEmailCategories = useRef<{ name: string; email: string; logoUrl?: string; bgColor?: string }[]>([]);

  const socialChanged = JSON.stringify(socialLinks) !== JSON.stringify(initialSocialLinks.current);
  const feeChanged = JSON.stringify(feeSettings) !== JSON.stringify(initialFeeSettings.current);
  const membershipChanged = JSON.stringify(membershipTypes) !== JSON.stringify(initialMembershipTypes.current)
    || requiredApprovals !== initialRequiredApprovals.current;
  const categoriesChanged = JSON.stringify(emailCategories) !== JSON.stringify(initialEmailCategories.current);

  // Load existing settings on mount
  useEffect(() => {
    (async () => {
      try {
        const res = await fetch('/api/settings');
        const json = await res.json();
        if (json.success && json.data) {
          const s = json.data as Record<string, string>;
          const loadedSocial = {
            instagram: s['social_instagram'] || '',
            facebook: s['social_facebook'] || '',
            linkedin: s['social_linkedin'] || '',
            youtube: s['social_youtube'] || '',
          };
          setSocialLinks(loadedSocial);
          initialSocialLinks.current = loadedSocial;

          const loadedFees = {
            squareFeePercent: s['fee_square_percent'] || '',
            squareFeeFixed: s['fee_square_fixed'] || '',
            paypalFeePercent: s['fee_paypal_percent'] || '',
            paypalFeeFixed: s['fee_paypal_fixed'] || '',
            zelleEmail: s['zelle_email'] || '',
            zellePhone: s['zelle_phone'] || '',
          };
          setFeeSettings(loadedFees);
          initialFeeSettings.current = loadedFees;

          try {
            const types = JSON.parse(s['membership_types'] || '[]');
            if (Array.isArray(types) && types.length > 0) {
              const mapped = types.map((t: { name: string; price: number }) => ({ name: t.name, price: String(t.price) }));
              setMembershipTypes(mapped);
              initialMembershipTypes.current = mapped;
            }
          } catch { /* ignore */ }
          const loadedApprovals = s['membership_required_approvals'] || '3';
          setRequiredApprovals(loadedApprovals);
          initialRequiredApprovals.current = loadedApprovals;

          try {
            const cats = JSON.parse(s['email_categories'] || '[]');
            if (Array.isArray(cats)) {
              setEmailCategories(cats);
              initialEmailCategories.current = cats;
            }
          } catch { /* ignore */ }
        }
      } catch {
        // Settings may not exist yet
      }
    })();
  }, []);

  const saveSocialLinks = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const errors: Record<string, string | null> = {};
    errors.instagram = validateUrl(socialLinks.instagram);
    errors.facebook = validateUrl(socialLinks.facebook);
    errors.linkedin = validateUrl(socialLinks.linkedin);
    errors.youtube = validateUrl(socialLinks.youtube);
    setFieldErrors((prev) => ({ ...prev, ...errors }));
    if (Object.values(errors).some(Boolean)) return;
    setSavingSocial(true);
    try {
      const res = await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          settings: {
            social_instagram: socialLinks.instagram,
            social_facebook: socialLinks.facebook,
            social_linkedin: socialLinks.linkedin,
            social_youtube: socialLinks.youtube,
          },
        }),
      });
      const json = await res.json();
      if (json.success) {
        toast.success('Social media links saved');
        initialSocialLinks.current = { ...socialLinks };
      } else toast.error(json.error || 'Failed to save');
    } catch {
      toast.error('Failed to save social media links');
    } finally {
      setSavingSocial(false);
    }
  };

  const saveFeeSettings = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setSavingFees(true);
    try {
      const res = await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          settings: {
            fee_square_percent: feeSettings.squareFeePercent,
            fee_square_fixed: feeSettings.squareFeeFixed,
            fee_paypal_percent: feeSettings.paypalFeePercent,
            fee_paypal_fixed: feeSettings.paypalFeeFixed,
            zelle_email: feeSettings.zelleEmail,
            zelle_phone: feeSettings.zellePhone,
          },
        }),
      });
      const json = await res.json();
      if (json.success) {
        toast.success('Payment settings saved');
        initialFeeSettings.current = { ...feeSettings };
      } else toast.error(json.error || 'Failed to save');
    } catch {
      toast.error('Failed to save fee settings');
    } finally {
      setSavingFees(false);
    }
  };

  const saveMembershipSettings = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setSavingMembership(true);
    try {
      const typesPayload = membershipTypes
        .filter((t) => t.name.trim())
        .map((t) => ({ name: t.name.trim(), price: parseFloat(t.price) || 0 }));
      const res = await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          settings: {
            membership_types: JSON.stringify(typesPayload),
            membership_required_approvals: String(Math.max(1, parseInt(requiredApprovals, 10) || 3)),
          },
        }),
      });
      const json = await res.json();
      if (json.success) {
        toast.success('Membership settings saved');
        initialMembershipTypes.current = [...membershipTypes];
        initialRequiredApprovals.current = requiredApprovals;
      } else toast.error(json.error || 'Failed to save');
    } catch {
      toast.error('Failed to save membership settings');
    } finally {
      setSavingMembership(false);
    }
  };

  const saveEmailCategories = async () => {
    setSavingCategories(true);
    try {
      const res = await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          settings: {
            email_categories: JSON.stringify(emailCategories.filter((c) => c.name || c.email)),
          },
        }),
      });
      const json = await res.json();
      if (json.success) {
        toast.success('Event categories saved');
        initialEmailCategories.current = [...emailCategories];
      } else toast.error(json.error || 'Failed to save');
    } catch {
      toast.error('Failed to save event categories');
    } finally {
      setSavingCategories(false);
    }
  };

  const handleLogoUpload = async (index: number, file: File) => {
    setUploadingLogo(index);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const oldLogoUrl = emailCategories[index].logoUrl;
      if (oldLogoUrl) formData.append('oldLogoUrl', oldLogoUrl);

      const res = await fetch('/api/upload/category-logo', { method: 'POST', body: formData });
      const json = await res.json();
      if (json.success) {
        const updated = [...emailCategories];
        updated[index] = { ...updated[index], logoUrl: json.data.webViewLink };
        setEmailCategories(updated);
        toast.success('Logo uploaded');
      } else {
        toast.error(json.error || 'Failed to upload logo');
      }
    } catch {
      toast.error('Failed to upload logo');
    } finally {
      setUploadingLogo(null);
    }
  };

  const removeLogo = (index: number) => {
    const updated = [...emailCategories];
    updated[index] = { ...updated[index], logoUrl: undefined };
    setEmailCategories(updated);
  };

  const testConnection = async (source: 'square' | 'paypal') => {
    const setTesting = source === 'square' ? setTestingSquare : setTestingPayPal;
    const setStatus = source === 'square' ? setSquareStatus : setPaypalStatus;

    setTesting(true);
    try {
      // Attempt to sync 0 days to test the connection
      const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
      const res = await fetch('/api/fin/transactions/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: source,
          startDate: today,
          endDate: today,
        }),
      });
      const json = await res.json();
      setStatus(json.success);
      if (json.success) toast.success(`${source === 'square' ? 'Square' : 'PayPal'} connection successful`);
      else toast.error(`${source === 'square' ? 'Square' : 'PayPal'} connection failed: ${json.error}`);
    } catch {
      setStatus(false);
      toast.error('Connection test failed');
    } finally {
      setTesting(false);
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    try {
      const res = await fetch('/api/fin/transactions/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: syncSource === 'Square' ? 'square' : 'paypal',
          startDate: syncStartDate,
          endDate: syncEndDate,
        }),
      });
      const json = await res.json();
      if (json.success) {
        toast.success(`Synced ${json.data.imported} new transactions (${json.data.skipped} duplicates skipped)`);
        setShowSyncModal(false);
      } else {
        toast.error(json.error || 'Sync failed');
      }
    } catch {
      toast.error('Sync failed');
    } finally {
      setSyncing(false);
    }
  };

  const handlePreviewRollover = async () => {
    setRolloverLoading(true);
    try {
      const res = await fetch(`/api/members/rollover?year=${selectedYear}`);
      const json = await res.json();
      if (json.success) {
        setRolloverPreview(json.data);
        setShowRolloverModal(true);
      } else {
        toast.error(json.error || 'Failed to preview rollover');
      }
    } catch {
      toast.error('Failed to preview rollover');
    } finally {
      setRolloverLoading(false);
    }
  };

  const handleConfirmRollover = async () => {
    setRolloverRunning(true);
    try {
      const res = await fetch('/api/members/rollover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ year: selectedYear }),
      });
      const json = await res.json();
      if (json.success) {
        toast.success(`Rollover complete: ${json.data.count} member(s) moved to Not Renewed`);
        const refreshed = await fetch(`/api/members/rollover?year=${selectedYear}`);
        const refreshedJson = await refreshed.json();
        if (refreshedJson.success) setRolloverPreview(refreshedJson.data);
      } else {
        toast.error(json.error || 'Rollover failed');
      }
    } catch {
      toast.error('Rollover failed');
    } finally {
      setRolloverRunning(false);
    }
  };

  const role = (session?.user as Record<string, unknown>)?.role as string;
  const isAdmin = role === 'admin';

  return (
    <>
      <PageHeader title="Settings" description="Application configuration and integrations" />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* ===== Left Column: General & Organization ===== */}
        <div className="space-y-6">
          {/* User Info */}
          <div className="card p-6">
            <h3 className="font-semibold text-gray-900 dark:text-gray-100 mb-4 flex items-center gap-2">
              <HiOutlineCog6Tooth className="w-5 h-5" /> Account
            </h3>
            <div className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-gray-500 dark:text-gray-400">Name</span>
                <span className="font-medium">{session?.user?.name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500 dark:text-gray-400">Email</span>
                <span className="font-medium">{session?.user?.email}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500 dark:text-gray-400">Role</span>
                <span className="font-medium capitalize">{role}</span>
              </div>
            </div>
          </div>

        {/* Data Year */}
        <div className="card p-6">
          <h3 className="font-semibold text-gray-900 dark:text-gray-100 mb-4 flex items-center gap-2">
            <HiOutlineCalendarDays className="w-5 h-5" /> Data Year
          </h3>
          <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">
            Select the active year for all financial data, events, and reports displayed across the application.
          </p>
          <div className="flex items-center gap-3">
            <select
              value={selectedYear}
              onChange={(e) => setSelectedYear(parseInt(e.target.value))}
              className="select w-32"
            >
              {Array.from({ length: 6 }, (_, i) => new Date().getFullYear() + 1 - i).map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
            <button
              onClick={() => {
                setYear(selectedYear);
                toast.success(`Active year set to ${selectedYear}`);
              }}
              disabled={selectedYear === year}
              className="btn-primary"
            >
              Apply
            </button>
            {selectedYear === year && (
              <span className="text-xs text-gray-500 dark:text-gray-400">Current</span>
            )}
          </div>
        </div>

        {/* Membership Rollover */}
        {isAdmin && (
          <div className="card p-6">
            <h3 className="font-semibold text-gray-900 dark:text-gray-100 mb-4 flex items-center gap-2">
              <HiOutlineUserGroup className="w-5 h-5" /> Membership Rollover
            </h3>
            <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">
              Mark members who haven&apos;t renewed for {selectedYear} as &quot;Not Renewed&quot; (picks up the year selected above). Life members and anyone who already renewed for {selectedYear} are skipped automatically. Safe to re-run.
            </p>
            <button onClick={handlePreviewRollover} disabled={rolloverLoading} className="btn-primary flex items-center gap-2">
              {rolloverLoading ? (
                <>
                  <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  Loading...
                </>
              ) : (
                <>
                  <HiOutlineUserGroup className="w-4 h-4" /> Preview Rollover ({selectedYear})
                </>
              )}
            </button>
          </div>
        )}

          {/* Membership Settings */}
          <div className="card p-6">
            <h3 className="font-semibold text-gray-900 dark:text-gray-100 mb-4 flex items-center gap-2">
              <HiOutlineUserGroup className="w-5 h-5" /> Membership
            </h3>
            <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">
              Set the yearly membership cost and approval requirements for new member applications.
            </p>
            <form onSubmit={saveMembershipSettings} className="space-y-4">
              <div>
                <label className="label">Membership Types</label>
                <div className="space-y-2">
                  {membershipTypes.map((mt, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <input
                        type="text"
                        value={mt.name}
                        onChange={(e) => {
                          const updated = [...membershipTypes];
                          updated[i] = { ...updated[i], name: e.target.value };
                          setMembershipTypes(updated);
                        }}
                        className="input flex-1"
                        placeholder="Type name"
                        disabled={!isAdmin}
                      />
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={mt.price}
                        onChange={(e) => {
                          const updated = [...membershipTypes];
                          updated[i] = { ...updated[i], price: e.target.value };
                          setMembershipTypes(updated);
                        }}
                        className="input w-28"
                        placeholder="Price"
                        disabled={!isAdmin}
                      />
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => setMembershipTypes(membershipTypes.filter((_, j) => j !== i))}
                          className="p-2 text-gray-400 hover:text-red-600 rounded"
                          title="Remove"
                        >
                          <HiOutlineTrash className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  ))}
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => setMembershipTypes([...membershipTypes, { name: '', price: '' }])}
                      className="btn-secondary text-sm flex items-center gap-1"
                    >
                      <HiOutlinePlus className="w-4 h-4" /> Add Type
                    </button>
                  )}
                </div>
              </div>
              <div>
                <label className="label">Required BoD Approvals for New Applications</label>
                <input
                  type="number"
                  step="1"
                  min="1"
                  value={requiredApprovals}
                  onChange={(e) => setRequiredApprovals(e.target.value)}
                  className="input"
                  placeholder="3"
                  disabled={!isAdmin}
                />
                <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">
                  Number of Board of Directors approvals needed before a membership application is approved (minimum 1).
                </p>
              </div>
              {isAdmin && (
                <button type="submit" disabled={savingMembership || !membershipChanged} className="btn-primary">
                  {savingMembership ? 'Saving...' : 'Save Membership Settings'}
                </button>
              )}
            </form>
          </div>
        </div>

        {/* ===== Right Column: Configuration & Integrations ===== */}
        <div className="space-y-6">
        {/* Social Media Links */}
        <div className="card p-6">
          <h3 className="font-semibold text-gray-900 dark:text-gray-100 mb-4 flex items-center gap-2">
            <HiOutlineGlobeAlt className="w-5 h-5" /> Social Media Links
          </h3>
          <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">
            URLs shown as QR codes on the event home page so attendees can follow your accounts.
          </p>
          <form onSubmit={saveSocialLinks} className="space-y-3">
            <div>
              <label className="label">Instagram URL</label>
              <input
                type="url"
                value={socialLinks.instagram}
                onChange={(e) => { setSocialLinks({ ...socialLinks, instagram: e.target.value }); setFieldErrors((fe) => ({ ...fe, instagram: null })); }}
                onBlur={() => setFieldErrors((fe) => ({ ...fe, instagram: validateUrl(socialLinks.instagram) }))}
                className={`input ${fieldErrors.instagram ? 'border-red-500 dark:border-red-500' : ''}`}
                placeholder="https://instagram.com/yourorg"
                disabled={!isAdmin}
              />
              <FieldError error={fieldErrors.instagram} />
            </div>
            <div>
              <label className="label">Facebook URL</label>
              <input
                type="url"
                value={socialLinks.facebook}
                onChange={(e) => { setSocialLinks({ ...socialLinks, facebook: e.target.value }); setFieldErrors((fe) => ({ ...fe, facebook: null })); }}
                onBlur={() => setFieldErrors((fe) => ({ ...fe, facebook: validateUrl(socialLinks.facebook) }))}
                className={`input ${fieldErrors.facebook ? 'border-red-500 dark:border-red-500' : ''}`}
                placeholder="https://facebook.com/yourorg"
                disabled={!isAdmin}
              />
              <FieldError error={fieldErrors.facebook} />
            </div>
            <div>
              <label className="label">LinkedIn URL</label>
              <input
                type="url"
                value={socialLinks.linkedin}
                onChange={(e) => { setSocialLinks({ ...socialLinks, linkedin: e.target.value }); setFieldErrors((fe) => ({ ...fe, linkedin: null })); }}
                onBlur={() => setFieldErrors((fe) => ({ ...fe, linkedin: validateUrl(socialLinks.linkedin) }))}
                className={`input ${fieldErrors.linkedin ? 'border-red-500 dark:border-red-500' : ''}`}
                placeholder="https://linkedin.com/company/yourorg"
                disabled={!isAdmin}
              />
              <FieldError error={fieldErrors.linkedin} />
            </div>
            <div>
              <label className="label">YouTube URL</label>
              <input
                type="url"
                value={socialLinks.youtube}
                onChange={(e) => { setSocialLinks({ ...socialLinks, youtube: e.target.value }); setFieldErrors((fe) => ({ ...fe, youtube: null })); }}
                onBlur={() => setFieldErrors((fe) => ({ ...fe, youtube: validateUrl(socialLinks.youtube) }))}
                className={`input ${fieldErrors.youtube ? 'border-red-500 dark:border-red-500' : ''}`}
                placeholder="https://youtube.com/@yourorg"
                disabled={!isAdmin}
              />
              <FieldError error={fieldErrors.youtube} />
            </div>
            {isAdmin && (
              <button type="submit" disabled={savingSocial || !socialChanged} className="btn-primary">
                {savingSocial ? 'Saving...' : 'Save Social Links'}
              </button>
            )}
          </form>
        </div>

        {/* Event Categories */}
        <div className="card p-6">
          <h3 className="font-semibold text-gray-900 dark:text-gray-100 mb-4 flex items-center gap-2">
            <HiOutlineEnvelope className="w-5 h-5" /> Event Categories
          </h3>
          <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">
            Define email categories with associated Gmail addresses. These are used as &quot;From&quot; addresses when composing emails and for tagging events.
          </p>
          <div className="space-y-3">
            {emailCategories.map((cat, i) => (
              <div key={i} className="p-3 bg-gray-50 dark:bg-gray-700 rounded-lg space-y-2">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={cat.name}
                    onChange={(e) => {
                      const updated = [...emailCategories];
                      updated[i] = { ...updated[i], name: e.target.value };
                      setEmailCategories(updated);
                    }}
                    className="input flex-1"
                    placeholder="Category name"
                    disabled={!isAdmin}
                  />
                  <input
                    type="email"
                    value={cat.email}
                    onChange={(e) => {
                      const updated = [...emailCategories];
                      updated[i] = { ...updated[i], email: e.target.value };
                      setEmailCategories(updated);
                    }}
                    className="input flex-1"
                    placeholder="email@example.com"
                    disabled={!isAdmin}
                  />
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => setEmailCategories(emailCategories.filter((_, j) => j !== i))}
                      className="p-2 text-gray-400 hover:text-red-600 rounded"
                      title="Remove"
                    >
                      <HiOutlineTrash className="w-4 h-4" />
                    </button>
                  )}
                </div>
                {/* Logo upload */}
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded border border-gray-200 dark:border-gray-600 overflow-hidden flex-shrink-0 flex items-center justify-center bg-white dark:bg-gray-800">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={cat.logoUrl || '/logo.png'}
                      alt={`${cat.name || 'Category'} logo`}
                      className="w-full h-full object-contain"
                    />
                  </div>
                  {isAdmin && (
                    <div className="flex items-center gap-2">
                      <label className="btn-secondary text-xs py-1.5 px-3 cursor-pointer flex items-center gap-1">
                        <HiOutlinePhoto className="w-3.5 h-3.5" />
                        {uploadingLogo === i ? 'Uploading...' : 'Upload Logo'}
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/gif,image/webp,image/svg+xml"
                          className="hidden"
                          disabled={uploadingLogo === i}
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) handleLogoUpload(i, file);
                            e.target.value = '';
                          }}
                        />
                      </label>
                      {cat.logoUrl && (
                        <button
                          type="button"
                          onClick={() => removeLogo(i)}
                          className="text-xs text-gray-400 hover:text-red-600"
                          title="Remove logo (reverts to default)"
                        >
                          Remove
                        </button>
                      )}
                      <span className="text-xs text-gray-400 dark:text-gray-500">
                        {cat.logoUrl ? 'Custom logo' : 'Using default logo'}
                      </span>
                    </div>
                  )}
                  {!isAdmin && (
                    <span className="text-xs text-gray-400 dark:text-gray-500">
                      {cat.logoUrl ? 'Custom logo' : 'Default logo'}
                    </span>
                  )}
                </div>
                {/* Background color picker */}
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs text-gray-500 dark:text-gray-400 mr-1">Event Background:</span>
                  {CATEGORY_BG_COLORS.map((color) => (
                    <button
                      key={color.value}
                      type="button"
                      disabled={!isAdmin}
                      onClick={() => {
                        const updated = [...emailCategories];
                        updated[i] = { ...updated[i], bgColor: color.value || undefined };
                        setEmailCategories(updated);
                      }}
                      className={`w-7 h-7 rounded-lg ${color.preview} border-2 transition-all ${
                        (cat.bgColor || '') === color.value
                          ? 'border-primary-500 ring-2 ring-primary-300 scale-110'
                          : 'border-gray-300 dark:border-gray-500 hover:scale-105'
                      }`}
                      title={color.label}
                    />
                  ))}
                  <span className="text-[10px] text-gray-400 dark:text-gray-500 ml-1">
                    {CATEGORY_BG_COLORS.find((c) => c.value === (cat.bgColor || ''))?.label || 'Default (Slate)'}
                  </span>
                </div>
              </div>
            ))}
            {isAdmin && (
              <button
                type="button"
                onClick={() => setEmailCategories([...emailCategories, { name: '', email: '', logoUrl: undefined }])}
                className="btn-secondary text-sm flex items-center gap-1"
              >
                <HiOutlinePlus className="w-4 h-4" /> Add Category
              </button>
            )}
            {isAdmin && (
              <button onClick={saveEmailCategories} disabled={savingCategories || !categoriesChanged} className="btn-primary">
                {savingCategories ? 'Saving...' : 'Save Event Categories'}
              </button>
            )}
          </div>
        </div>

        {/* Credit Card Fees */}
        <div className="card p-6">
          <h3 className="font-semibold text-gray-900 dark:text-gray-100 mb-4 flex items-center gap-2">
            <HiOutlineCreditCard className="w-5 h-5" /> Payment Method Settings
          </h3>
          <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">
            Configure processing fees and payment options. Fees are shown to the customer during payment so they cover the processing cost.
          </p>
          <form onSubmit={saveFeeSettings} className="space-y-4">
            <div>
              <p className="text-sm font-medium text-gray-600 dark:text-gray-300 mb-2 flex items-center gap-2">
                <FaSquare className="w-3.5 h-3.5" /> Square (Card)
                <span className="inline-flex items-center gap-1 ml-auto">
                  <FaCcVisa className="w-5 h-3.5 text-blue-400" />
                  <FaCcMastercard className="w-5 h-3.5 text-orange-400" />
                  <FaCcAmex className="w-5 h-3.5 text-blue-300" />
                </span>
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label">Fee %</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={feeSettings.squareFeePercent}
                    onChange={(e) => setFeeSettings({ ...feeSettings, squareFeePercent: e.target.value })}
                    className="input"
                    placeholder="2.9"
                    disabled={!isAdmin}
                  />
                </div>
                <div>
                  <label className="label">Fixed Fee ($)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={feeSettings.squareFeeFixed}
                    onChange={(e) => setFeeSettings({ ...feeSettings, squareFeeFixed: e.target.value })}
                    className="input"
                    placeholder="0.30"
                    disabled={!isAdmin}
                  />
                </div>
              </div>
            </div>
            <div>
              <p className="text-sm font-medium text-gray-600 dark:text-gray-300 mb-2 flex items-center gap-2">
                <FaPaypal className="w-3.5 h-3.5 text-[#00457C]" /> PayPal
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label">Fee %</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={feeSettings.paypalFeePercent}
                    onChange={(e) => setFeeSettings({ ...feeSettings, paypalFeePercent: e.target.value })}
                    className="input"
                    placeholder="3.49"
                    disabled={!isAdmin}
                  />
                </div>
                <div>
                  <label className="label">Fixed Fee ($)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={feeSettings.paypalFeeFixed}
                    onChange={(e) => setFeeSettings({ ...feeSettings, paypalFeeFixed: e.target.value })}
                    className="input"
                    placeholder="0.49"
                    disabled={!isAdmin}
                  />
                </div>
              </div>
            </div>
            <div className="border-t border-gray-200 dark:border-gray-600 pt-4">
              <p className="text-sm font-medium text-gray-600 dark:text-gray-300 mb-1">Zelle</p>
              <p className="text-xs text-gray-500 dark:text-gray-400 mb-2">
                Provide Zelle account details so customers can pay without processing fees. Leave blank to hide Zelle as a payment option.
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label">Zelle Email</label>
                  <input
                    type="email"
                    value={feeSettings.zelleEmail}
                    onChange={(e) => setFeeSettings({ ...feeSettings, zelleEmail: e.target.value })}
                    className="input"
                    placeholder="payments@meant.org"
                    disabled={!isAdmin}
                  />
                </div>
                <div>
                  <label className="label">Zelle Phone</label>
                  <input
                    type="tel"
                    value={feeSettings.zellePhone}
                    onChange={(e) => setFeeSettings({ ...feeSettings, zellePhone: e.target.value })}
                    className="input"
                    placeholder="(555) 123-4567"
                    disabled={!isAdmin}
                  />
                </div>
              </div>
            </div>
            {isAdmin && (
              <button type="submit" disabled={savingFees || !feeChanged} className="btn-primary">
                {savingFees ? 'Saving...' : 'Save Payment Settings'}
              </button>
            )}
          </form>
        </div>

        {/* Integration Status */}
        <div className="card p-6">
          <h3 className="font-semibold text-gray-900 dark:text-gray-100 mb-4 flex items-center gap-2">
            <HiOutlineArrowPath className="w-5 h-5" /> Payment Integrations
          </h3>

          <div className="space-y-4">
            {/* Square */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 bg-gray-100 dark:bg-gray-700 rounded-lg">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-black rounded-lg flex items-center justify-center flex-shrink-0">
                  <FaSquare className="w-5 h-5 text-white" />
                </div>
                <div>
                  <p className="font-medium text-sm">Square</p>
                  <p className="text-xs text-gray-500 dark:text-gray-400">Transaction sync (read-only)</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {squareStatus !== null && (
                  squareStatus ? (
                    <HiOutlineCheckCircle className="w-5 h-5 text-green-500" />
                  ) : (
                    <HiOutlineXCircle className="w-5 h-5 text-red-500" />
                  )
                )}
                {isAdmin && (
                  <button
                    onClick={() => testConnection('square')}
                    disabled={testingSquare}
                    className="btn-secondary text-xs py-1.5 px-3"
                  >
                    {testingSquare ? 'Testing...' : 'Test Connection'}
                  </button>
                )}
              </div>
            </div>

            {/* PayPal */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 bg-gray-100 dark:bg-gray-700 rounded-lg">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-[#003087] rounded-lg flex items-center justify-center flex-shrink-0">
                  <FaPaypal className="w-5 h-5 text-white" />
                </div>
                <div>
                  <p className="font-medium text-sm">PayPal</p>
                  <p className="text-xs text-gray-500 dark:text-gray-400">Transaction sync (read-only)</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {paypalStatus !== null && (
                  paypalStatus ? (
                    <HiOutlineCheckCircle className="w-5 h-5 text-green-500" />
                  ) : (
                    <HiOutlineXCircle className="w-5 h-5 text-red-500" />
                  )
                )}
                {isAdmin && (
                  <button
                    onClick={() => testConnection('paypal')}
                    disabled={testingPayPal}
                    className="btn-secondary text-xs py-1.5 px-3"
                  >
                    {testingPayPal ? 'Testing...' : 'Test Connection'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Sync Transactions */}
        {isAdmin && (
          <div className="card p-6">
            <h3 className="font-semibold text-gray-900 dark:text-gray-100 mb-4 flex items-center gap-2">
              <HiOutlineArrowPath className="w-5 h-5" /> Sync Transactions
            </h3>
            <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">
              Import transactions from Square or PayPal. Duplicate transactions are automatically skipped.
            </p>
            <button onClick={() => setShowSyncModal(true)} className="btn-primary flex items-center gap-2">
              <HiOutlineArrowPath className="w-4 h-4" /> Sync Transactions
            </button>
          </div>
        )}

        </div>
      </div>

      {/* Sync Modal */}
      {showSyncModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={() => setShowSyncModal(false)}>
          <div className="bg-white dark:bg-gray-800 rounded-xl shadow-xl max-w-md w-full mx-4 p-6" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-lg font-semibold mb-4 text-gray-900 dark:text-gray-100">Sync Transactions</h2>
            <div className="space-y-4">
              <div>
                <label className="label">Source</label>
                <select value={syncSource} onChange={(e) => setSyncSource(e.target.value as 'Square' | 'PayPal')} className="select">
                  <option value="Square">Square</option>
                  <option value="PayPal">PayPal</option>
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="label">Start Date</label>
                  <input type="date" value={syncStartDate} onChange={(e) => setSyncStartDate(e.target.value)} className="input" />
                </div>
                <div>
                  <label className="label">End Date</label>
                  <input type="date" value={syncEndDate} onChange={(e) => setSyncEndDate(e.target.value)} className="input" />
                </div>
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Duplicate transactions will be automatically skipped based on transaction ID.
              </p>
              <div className="flex justify-end gap-3">
                <button onClick={() => setShowSyncModal(false)} className="btn-secondary">Cancel</button>
                <button onClick={handleSync} disabled={syncing} className="btn-primary flex items-center gap-2">
                  {syncing ? (
                    <>
                      <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      Syncing...
                    </>
                  ) : (
                    <>
                      <HiOutlineArrowPath className="w-4 h-4" /> Sync Now
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Membership Rollover Modal */}
      {showRolloverModal && rolloverPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={() => !rolloverRunning && setShowRolloverModal(false)}>
          <div className="bg-white dark:bg-gray-800 rounded-xl shadow-xl max-w-lg w-full mx-4 p-6" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-lg font-semibold mb-4 text-gray-900 dark:text-gray-100">Membership Rollover — {rolloverPreview.year}</h2>
            {rolloverPreview.alreadyRan && (
              <div className="mb-4 p-3 rounded-lg bg-amber-50 dark:bg-amber-900/20 text-xs text-amber-700 dark:text-amber-400">
                Already completed for {rolloverPreview.year} on {new Date(rolloverPreview.alreadyRan.ranAt).toLocaleString()} by {rolloverPreview.alreadyRan.ranBy} — {rolloverPreview.alreadyRan.count} member(s).
              </div>
            )}
            <p className="text-sm text-gray-600 dark:text-gray-400 mb-3">
              {rolloverPreview.eligible.length} member(s) will be marked &quot;Not Renewed&quot; (life members and members who already renewed for {rolloverPreview.year} are excluded):
            </p>
            <div className="max-h-64 overflow-y-auto border border-gray-200 dark:border-gray-700 rounded-lg mb-4">
              {rolloverPreview.eligible.length === 0 ? (
                <div className="p-4 text-sm text-gray-400 text-center">Nothing to do — everyone is current or already marked.</div>
              ) : (
                <table className="w-full text-xs">
                  <thead className="bg-gray-50 dark:bg-gray-900/50">
                    <tr>
                      <th className="p-2 text-left">Name</th>
                      <th className="p-2 text-left">Email</th>
                      <th className="p-2 text-left">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rolloverPreview.eligible.map((m) => (
                      <tr key={m.id} className="border-t border-gray-100 dark:border-gray-800">
                        <td className="p-2">{m.name}</td>
                        <td className="p-2">{m.email}</td>
                        <td className="p-2">{m.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            <div className="flex justify-end gap-3">
              <button onClick={() => setShowRolloverModal(false)} disabled={rolloverRunning} className="btn-secondary">Cancel</button>
              <button onClick={handleConfirmRollover} disabled={rolloverRunning || rolloverPreview.eligible.length === 0} className="btn-primary flex items-center gap-2">
                {rolloverRunning ? (
                  <>
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    Running...
                  </>
                ) : 'Confirm Rollover'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
