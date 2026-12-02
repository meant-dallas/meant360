'use client';

import { useState } from 'react';
import PublicLayout from '@/components/events/PublicLayout';
import PaymentForm from '@/components/events/PaymentForm';
import FieldError from '@/components/ui/FieldError';
import OtpInput from '@/components/ui/OtpInput';
import { HiOutlineCheckCircle, HiOutlineExclamationTriangle, HiCheck, HiOutlinePlus, HiOutlineTrash } from 'react-icons/hi2';
import { calculateAge, formatPhone, stripPhone } from '@/lib/utils';

const PAYMENTS_ENABLED = process.env.NEXT_PUBLIC_PAYMENTS_ENABLED === 'true';

type VerifyStep = 'verify_email' | 'verify_code';
type WizardStep = 'personal' | 'address' | 'spouse' | 'children' | 'sponsor' | 'review' | 'payment' | 'success';

const STEP_ORDER: WizardStep[] = ['personal', 'address', 'spouse', 'children', 'sponsor', 'review', 'payment', 'success'];
const STEP_LABELS: Record<WizardStep, string> = {
  personal: 'Personal',
  address: 'Address',
  spouse: 'Spouse',
  children: 'Children',
  sponsor: 'Sponsor',
  review: 'Review',
  payment: 'Payment',
  success: 'Done',
};

interface MembershipTypeOption {
  name: string;
  price: number;
}

interface ChildEntry {
  name: string;
  age: string;
  sex: string;
  grade: string;
  dateOfBirth: string;
}

const emptyChild = (): ChildEntry => ({ name: '', age: '', sex: '', grade: '', dateOfBirth: '' });

interface MembershipApplyClientProps {
  membershipTypes: MembershipTypeOption[];
  feeSettings: { squareFeePercent: number; squareFeeFixed: number; paypalFeePercent: number; paypalFeeFixed: number; zelleEmail: string; zellePhone: string };
}

export default function MembershipApplyClient({ membershipTypes: serverMembershipTypes, feeSettings: serverFeeSettings }: MembershipApplyClientProps) {
  const [verifyStep, setVerifyStep] = useState<VerifyStep | null>('verify_email');
  const [verifyEmail, setVerifyEmail] = useState('');
  const [verifyCode, setVerifyCode] = useState('');
  const [verifyError, setVerifyError] = useState('');
  const [verifySending, setVerifySending] = useState(false);

  const [step, setStep] = useState<WizardStep>('personal');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const membershipTypes = serverMembershipTypes;
  const [selectedMembershipType, setSelectedMembershipType] = useState('');
  const feeSettings = serverFeeSettings;

  // Sponsor info
  const [sponsorName, setSponsorName] = useState('');
  const [sponsorEmail, setSponsorEmail] = useState('');
  const [sponsorPhone, setSponsorPhone] = useState('');

  // Personal info
  const [firstName, setFirstName] = useState('');
  const [middleName, setMiddleName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [homePhone, setHomePhone] = useState('');
  const [cellPhone, setCellPhone] = useState('');
  const [qualifyingDegree, setQualifyingDegree] = useState('');
  const [nativePlace, setNativePlace] = useState('');
  const [college, setCollege] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [employer, setEmployer] = useState('');
  const [specialInterests, setSpecialInterests] = useState('');

  // Address
  const [street, setStreet] = useState('');
  const [street2, setStreet2] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [zipCode, setZipCode] = useState('');
  const [country, setCountry] = useState('USA');

  // Spouse
  const [spouseFirstName, setSpouseFirstName] = useState('');
  const [spouseMiddleName, setSpouseMiddleName] = useState('');
  const [spouseLastName, setSpouseLastName] = useState('');
  const [spouseEmail, setSpouseEmail] = useState('');
  const [spousePhone, setSpousePhone] = useState('');
  const [spouseNativePlace, setSpouseNativePlace] = useState('');
  const [spouseCompany, setSpouseCompany] = useState('');
  const [spouseCollege, setSpouseCollege] = useState('');
  const [spouseQualifyingDegree, setSpouseQualifyingDegree] = useState('');

  // Children
  const [children, setChildren] = useState<ChildEntry[]>([]);

  // Payment result
  const [paymentInfo, setPaymentInfo] = useState<{ method: string; transactionId: string } | null>(null);

  const membershipCost = membershipTypes.find((t) => t.name === selectedMembershipType)?.price || 0;

  async function handleSendOtp() {
    const trimmed = verifyEmail.trim().toLowerCase();
    if (!trimmed || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setVerifyError('Please enter a valid email address');
      return;
    }
    setVerifyError('');
    setVerifySending(true);
    try {
      const res = await fetch('/api/membership-applications/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: trimmed }),
      });
      const json = await res.json();
      if (json.success) {
        setVerifyStep('verify_code');
      } else {
        setVerifyError(json.error || 'Failed to send verification code');
      }
    } catch {
      setVerifyError('Failed to send verification code');
    } finally {
      setVerifySending(false);
    }
  }

  async function handleVerifyOtp() {
    if (verifySending) return;
    if (!verifyCode.trim() || verifyCode.trim().length !== 6) {
      setVerifyError('Please enter the 6-digit code');
      return;
    }
    setVerifyError('');
    setVerifySending(true);
    try {
      const res = await fetch('/api/membership-applications/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: verifyEmail.trim().toLowerCase(), code: verifyCode.trim() }),
      });
      const json = await res.json();
      if (json.success) {
        setEmail(verifyEmail.trim().toLowerCase());
        setVerifyStep(null);
      } else {
        setVerifyError(json.error || 'Invalid or expired code');
      }
    } catch {
      setVerifyError('Verification failed');
    } finally {
      setVerifySending(false);
    }
  }

  const stepIndex = STEP_ORDER.indexOf(step);

  function handlePhoneChange(value: string, setter: (v: string) => void) {
    const digits = value.replace(/\D/g, '').slice(0, 10);
    setter(formatPhone(digits) || digits);
  }

  function handleNameChange(value: string, setter: (v: string) => void, maxLen = 50) {
    const cleaned = value.replace(/[^a-zA-Z\s'.,-]/g, '').slice(0, maxLen);
    setter(cleaned);
  }

  function handleZipChange(value: string) {
    const digits = value.replace(/\D/g, '').slice(0, 5);
    setZipCode(digits);
  }

  function handleStateChange(value: string) {
    const letters = value.replace(/[^a-zA-Z]/g, '').slice(0, 2).toUpperCase();
    setState(letters);
  }

  function handleEmailChange(value: string, setter: (v: string) => void) {
    setter(value.replace(/\s/g, '').slice(0, 100));
  }

  function validatePhoneNumber(value: string): string | null {
    if (!value.trim()) return null;
    const digits = stripPhone(value);
    if (digits.length !== 10) return 'Phone number must be 10 digits';
    return null;
  }

  function validateEmail(value: string): string | null {
    if (!value.trim()) return null;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return 'Invalid email address';
    return null;
  }

  function validatePersonal(): boolean {
    const e: Record<string, string> = {};
    if (!firstName.trim()) e.firstName = 'First name is required';
    if (!lastName.trim()) e.lastName = 'Last name is required';
    if (!email.trim()) e.email = 'Email is required';
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) e.email = 'Invalid email address';
    if (!phone.trim() && !cellPhone.trim()) {
      e.phone = 'Phone or cell phone is required';
      e.cellPhone = 'Phone or cell phone is required';
    } else {
      if (phone.trim()) { const pe = validatePhoneNumber(phone); if (pe) e.phone = pe; }
      if (cellPhone.trim()) { const ce = validatePhoneNumber(cellPhone); if (ce) e.cellPhone = ce; }
    }
    if (homePhone.trim()) { const he = validatePhoneNumber(homePhone); if (he) e.homePhone = he; }
    if (!qualifyingDegree.trim()) e.qualifyingDegree = 'Qualifying degree is required';
    if (!college.trim()) e.college = 'College is required';
    if (!jobTitle.trim()) e.jobTitle = 'Job title is required';
    if (!employer.trim()) e.employer = 'Employer is required';
    if (membershipTypes.length > 0 && !selectedMembershipType) e.membershipType = 'Please select a membership type';
    setErrors(e);
    return Object.keys(e).length === 0;
  }

  function validateAddress(): boolean {
    const e: Record<string, string> = {};
    if (!street.trim()) e.street = 'Street address is required';
    if (!city.trim()) e.city = 'City is required';
    if (!state.trim()) e.state = 'State is required';
    else if (state.length !== 2) e.state = 'Enter 2-letter state code (e.g. TX)';
    if (!zipCode.trim()) e.zipCode = 'Zip code is required';
    else if (!/^\d{5}$/.test(zipCode)) e.zipCode = 'Zip code must be 5 digits';
    setErrors(e);
    return Object.keys(e).length === 0;
  }

  function validateSpouse(): boolean {
    const e: Record<string, string> = {};
    const isFamilyMembership = selectedMembershipType.toLowerCase().includes('family');
    if (isFamilyMembership) {
      if (!spouseFirstName.trim()) e.spouseFirstName = 'First name is required for Family membership';
      if (!spouseLastName.trim()) e.spouseLastName = 'Last name is required for Family membership';
      if (!spouseEmail.trim()) e.spouseEmail = 'Email is required for Family membership';
      else { const se = validateEmail(spouseEmail); if (se) e.spouseEmail = se; }
    } else if (spouseEmail.trim()) { const se = validateEmail(spouseEmail); if (se) e.spouseEmail = se; }
    if (spousePhone.trim()) { const sp = validatePhoneNumber(spousePhone); if (sp) e.spousePhone = sp; }
    setErrors(e);
    return Object.keys(e).length === 0;
  }

  function validateSponsor(): boolean {
    const e: Record<string, string> = {};
    if (!sponsorName.trim()) e.sponsorName = 'Sponsor name is required';
    if (!sponsorEmail.trim()) e.sponsorEmail = 'Sponsor email is required';
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(sponsorEmail)) e.sponsorEmail = 'Invalid email address';
    if (!sponsorPhone.trim()) e.sponsorPhone = 'Sponsor phone is required';
    else { const sp = validatePhoneNumber(sponsorPhone); if (sp) e.sponsorPhone = sp; }
    setErrors(e);
    return Object.keys(e).length === 0;
  }

  function goNext() {
    if (step === 'personal' && !validatePersonal()) return;
    if (step === 'address' && !validateAddress()) return;
    if (step === 'spouse' && !validateSpouse()) return;
    if (step === 'sponsor' && !validateSponsor()) return;
    setErrors({});
    const nextIdx = stepIndex + 1;
    if (nextIdx < STEP_ORDER.length) setStep(STEP_ORDER[nextIdx]);
  }

  function goBack() {
    setErrors({});
    const prevIdx = stepIndex - 1;
    if (prevIdx >= 0) setStep(STEP_ORDER[prevIdx]);
  }

  function buildPayload() {
    return {
      firstName: firstName.trim(),
      middleName: middleName.trim(),
      lastName: lastName.trim(),
      email: email.trim().toLowerCase(),
      phone: phone.trim(),
      homePhone: homePhone.trim(),
      cellPhone: cellPhone.trim(),
      qualifyingDegree: qualifyingDegree.trim(),
      nativePlace: nativePlace.trim(),
      college: college.trim(),
      jobTitle: jobTitle.trim(),
      employer: employer.trim(),
      specialInterests: specialInterests.trim(),
      address: { street, street2, city, state, zipCode, country },
      spouse: spouseFirstName.trim() ? {
        firstName: spouseFirstName.trim(),
        middleName: spouseMiddleName.trim(),
        lastName: spouseLastName.trim(),
        email: spouseEmail.trim(),
        phone: spousePhone.trim(),
        nativePlace: spouseNativePlace.trim(),
        company: spouseCompany.trim(),
        college: spouseCollege.trim(),
        qualifyingDegree: spouseQualifyingDegree.trim(),
      } : null,
      children: children.filter((c) => c.name.trim()),
      membershipType: selectedMembershipType,
      sponsorName: sponsorName.trim(),
      sponsorEmail: sponsorEmail.trim(),
      sponsorPhone: sponsorPhone.trim(),
      amountPaid: paymentInfo ? String(membershipCost) : '0',
      paymentMethod: paymentInfo?.method || '',
      transactionId: paymentInfo?.transactionId || '',
      paymentStatus: paymentInfo ? 'Paid' : (membershipCost > 0 ? 'Pending' : ''),
    };
  }

  async function handleSubmitAfterPayment(payment: { method: string; transactionId: string }) {
    setPaymentInfo(payment);
    setSubmitting(true);
    setSubmitError('');
    try {
      const isZelle = payment.method === 'zelle';
      const payload = {
        ...buildPayload(),
        amountPaid: String(membershipCost),
        paymentMethod: payment.method,
        transactionId: payment.transactionId,
        paymentStatus: isZelle ? 'Pending - Zelle' : 'Paid',
      };
      const res = await fetch('/api/membership-applications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Submission failed');
      setStep('success');
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to submit application');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSkipPayment() {
    setSubmitting(true);
    setSubmitError('');
    try {
      const payload = buildPayload();
      const res = await fetch('/api/membership-applications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Submission failed');
      setStep('success');
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to submit application');
    } finally {
      setSubmitting(false);
    }
  }

  function addChild() {
    setChildren([...children, emptyChild()]);
  }

  function removeChild(index: number) {
    setChildren(children.filter((_, i) => i !== index));
  }

  function updateChild(index: number, field: keyof ChildEntry, value: string) {
    const updated = [...children];
    const changes: Partial<ChildEntry> = { [field]: value };
    if (field === 'dateOfBirth') {
      changes.age = calculateAge(value);
    }
    updated[index] = { ...updated[index], ...changes };
    setChildren(updated);
  }

  const inputClass = 'w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 text-sm focus:ring-2 focus:ring-primary-500 focus:border-transparent';
  const labelClass = 'block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1';

  // Step indicator (only show for wizard steps, not success; hide payment if disabled)
  const showPaymentStep = membershipCost > 0 && PAYMENTS_ENABLED;
  const wizardSteps = STEP_ORDER.filter((s) => s !== 'success' && (s !== 'payment' || showPaymentStep));

  if (verifyStep) {
    return (
      <PublicLayout eventName="Membership Application" maxWidth="2xl">
        {verifyStep === 'verify_email' && (
          <div className="card p-6 md:p-8 text-center max-w-md mx-auto">
            <div className="w-12 h-12 bg-primary-100 dark:bg-primary-900/30 rounded-full flex items-center justify-center mx-auto mb-4">
              <HiOutlineCheckCircle className="w-7 h-7 text-primary-600 dark:text-primary-400" />
            </div>
            <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-2">Verify Your Email</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400 mb-6">
              Enter your email address to receive a verification code before starting your membership application.
            </p>
            {verifyError && (
              <div className="bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-700 rounded-lg p-3 mb-4">
                <p className="text-sm text-red-700 dark:text-red-300">{verifyError}</p>
              </div>
            )}
            <input
              type="email"
              className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 text-sm focus:ring-2 focus:ring-primary-500 focus:border-transparent mb-4"
              placeholder="your@email.com"
              value={verifyEmail}
              onChange={(e) => setVerifyEmail(e.target.value.replace(/\s/g, '').slice(0, 100))}
              onKeyDown={(e) => e.key === 'Enter' && handleSendOtp()}
            />
            <button
              onClick={handleSendOtp}
              disabled={verifySending}
              className="btn-primary w-full"
            >
              {verifySending ? 'Sending...' : 'Send Verification Code'}
            </button>
          </div>
        )}

        {verifyStep === 'verify_code' && (
          <div className="card p-6 md:p-8 text-center max-w-md mx-auto">
            <div className="w-12 h-12 bg-primary-100 dark:bg-primary-900/30 rounded-full flex items-center justify-center mx-auto mb-4">
              <HiOutlineCheckCircle className="w-7 h-7 text-primary-600 dark:text-primary-400" />
            </div>
            <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-2">Enter Verification Code</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400 mb-1">
              We sent a 6-digit code to:
            </p>
            <p className="text-sm font-medium text-gray-900 dark:text-gray-100 mb-6">
              {verifyEmail}
            </p>
            {verifyError && (
              <div className="bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-700 rounded-lg p-3 mb-4">
                <p className="text-sm text-red-700 dark:text-red-300">{verifyError}</p>
              </div>
            )}
            <OtpInput
              value={verifyCode}
              onChange={setVerifyCode}
              onComplete={handleVerifyOtp}
              onEnter={handleVerifyOtp}
              disabled={verifySending}
              autoFocus
              placeholder="000000"
              className="w-full px-3 py-3 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 text-center text-2xl font-bold tracking-[0.3em] focus:ring-2 focus:ring-primary-500 focus:border-transparent mb-4"
            />
            <button
              onClick={handleVerifyOtp}
              disabled={verifySending}
              className="btn-primary w-full"
            >
              {verifySending ? 'Verifying...' : 'Verify'}
            </button>
            <button
              onClick={() => { setVerifyStep('verify_email'); setVerifyCode(''); setVerifyError(''); }}
              className="mt-3 text-sm text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 underline"
            >
              Use a different email
            </button>
          </div>
        )}
      </PublicLayout>
    );
  }

  return (
    <PublicLayout eventName="Membership Application" maxWidth="2xl">
      {/* Step indicator */}
      {step !== 'success' && (
        <div className="flex items-center justify-center gap-1 mb-6 flex-wrap">
          {wizardSteps.map((s, i) => {
            const isComplete = STEP_ORDER.indexOf(s) < stepIndex;
            const isCurrent = s === step;
            return (
              <div key={s} className="flex items-center gap-1">
                <div
                  className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-medium ${
                    isComplete
                      ? 'bg-green-500 text-white'
                      : isCurrent
                        ? 'bg-primary-600 text-white'
                        : 'bg-gray-200 dark:bg-gray-700 text-gray-500 dark:text-gray-400'
                  }`}
                >
                  {isComplete ? <HiCheck className="w-3 h-3" /> : i + 1}
                </div>
                <span className={`text-xs hidden sm:inline ${isCurrent ? 'text-primary-600 dark:text-primary-400 font-medium' : 'text-gray-400'}`}>
                  {STEP_LABELS[s]}
                </span>
                {i < wizardSteps.length - 1 && (
                  <div className={`w-4 h-px ${isComplete ? 'bg-green-500' : 'bg-gray-300 dark:bg-gray-600'}`} />
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Personal Info Step */}
      {step === 'personal' && (
        <div className="card p-6 md:p-8 space-y-6">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Personal Information</h2>

          {/* Membership Type Selector */}
          {membershipTypes.length > 0 && (
            <div>
              <label className={labelClass}>Membership Type *</label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {membershipTypes.map((mt) => (
                  <label
                    key={mt.name}
                    className={`flex items-center gap-3 p-4 rounded-lg border cursor-pointer transition-colors ${
                      selectedMembershipType === mt.name
                        ? 'border-primary-500 bg-primary-50 dark:bg-primary-900/20'
                        : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600'
                    }`}
                  >
                    <input
                      type="radio"
                      name="membershipType"
                      value={mt.name}
                      checked={selectedMembershipType === mt.name}
                      onChange={(e) => setSelectedMembershipType(e.target.value)}
                      className="text-primary-600"
                    />
                    <div className="flex-1">
                      <span className="text-sm font-medium text-gray-900 dark:text-gray-100">{mt.name}</span>
                    </div>
                    <span className="text-sm font-semibold text-primary-600 dark:text-primary-400">${mt.price}</span>
                  </label>
                ))}
              </div>
              <FieldError error={errors.membershipType} />
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">
                For individual membership please email{' '}
                <a href="mailto:communications@meant.org" className="text-primary-600 dark:text-primary-400 hover:underline">
                  communications@meant.org
                </a>
              </p>
            </div>
          )}

          {/* Name */}
          <div>
            <h3 className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-3">Name</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className={labelClass}>First Name *</label>
                <input className={inputClass} value={firstName} onChange={(e) => handleNameChange(e.target.value, setFirstName)} maxLength={50} />
                <FieldError error={errors.firstName} />
              </div>
              <div>
                <label className={labelClass}>Middle Name</label>
                <input className={inputClass} value={middleName} onChange={(e) => handleNameChange(e.target.value, setMiddleName)} maxLength={50} />
              </div>
              <div>
                <label className={labelClass}>Last Name *</label>
                <input className={inputClass} value={lastName} onChange={(e) => handleNameChange(e.target.value, setLastName)} maxLength={50} />
                <FieldError error={errors.lastName} />
              </div>
            </div>
          </div>

          {/* Contact */}
          <div>
            <h3 className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-3">Contact</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className={labelClass}>Email * <span className="text-green-600 dark:text-green-400 text-xs font-normal">(verified)</span></label>
                <input className={`${inputClass} bg-gray-50 dark:bg-gray-700/50`} type="email" value={email} readOnly />
                <FieldError error={errors.email} />
              </div>
              <div>
                <label className={labelClass}>Phone *</label>
                <input className={inputClass} type="tel" value={phone} onChange={(e) => handlePhoneChange(e.target.value, setPhone)} placeholder="(xxx)-xxx-xxxx" />
                <FieldError error={errors.phone} />
                {!errors.phone && <p className="text-xs text-gray-400 mt-0.5">Either phone or cell phone is required</p>}
              </div>
              <div>
                <label className={labelClass}>Cell Phone *</label>
                <input className={inputClass} type="tel" value={cellPhone} onChange={(e) => handlePhoneChange(e.target.value, setCellPhone)} placeholder="(xxx)-xxx-xxxx" />
                <FieldError error={errors.cellPhone} />
              </div>
              <div>
                <label className={labelClass}>Home Phone</label>
                <input className={inputClass} type="tel" value={homePhone} onChange={(e) => handlePhoneChange(e.target.value, setHomePhone)} placeholder="(xxx)-xxx-xxxx" />
                <FieldError error={errors.homePhone} />
              </div>
            </div>
          </div>

          {/* Education & Work */}
          <div>
            <h3 className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-3">Education &amp; Work</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelClass}>Qualifying Degree *</label>
                <input className={inputClass} value={qualifyingDegree} onChange={(e) => setQualifyingDegree(e.target.value)} placeholder="e.g. B.Tech, M.S." maxLength={100} />
                <FieldError error={errors.qualifyingDegree} />
              </div>
              <div>
                <label className={labelClass}>College *</label>
                <input className={inputClass} value={college} onChange={(e) => setCollege(e.target.value)} maxLength={100} />
                <FieldError error={errors.college} />
              </div>
              <div>
                <label className={labelClass}>Job Title *</label>
                <input className={inputClass} value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} maxLength={100} />
                <FieldError error={errors.jobTitle} />
              </div>
              <div>
                <label className={labelClass}>Employer *</label>
                <input className={inputClass} value={employer} onChange={(e) => setEmployer(e.target.value)} maxLength={100} />
                <FieldError error={errors.employer} />
              </div>
              <div>
                <label className={labelClass}>Native Place</label>
                <input className={inputClass} value={nativePlace} onChange={(e) => setNativePlace(e.target.value)} maxLength={100} />
              </div>
            </div>
          </div>

          <div>
            <label className={labelClass}>Special Interests</label>
            <textarea className={inputClass} rows={2} value={specialInterests} onChange={(e) => setSpecialInterests(e.target.value)} placeholder="Hobbies, volunteer interests, etc." maxLength={500} />
          </div>
          <div className="flex justify-end pt-2">
            <button onClick={goNext} className="btn-primary px-8 py-2.5">Next</button>
          </div>
        </div>
      )}

      {/* Address Step */}
      {step === 'address' && (
        <div className="card p-6 md:p-8 space-y-6">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Address</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className={labelClass}>Street *</label>
              <input className={inputClass} value={street} onChange={(e) => setStreet(e.target.value)} placeholder="Street address" maxLength={200} />
              <FieldError error={errors.street} />
            </div>
            <div className="sm:col-span-2">
              <label className={labelClass}>Street 2</label>
              <input className={inputClass} value={street2} onChange={(e) => setStreet2(e.target.value)} placeholder="Apt, Suite, Unit, etc." maxLength={100} />
            </div>
            <div>
              <label className={labelClass}>City *</label>
              <input className={inputClass} value={city} onChange={(e) => setCity(e.target.value)} maxLength={50} />
              <FieldError error={errors.city} />
            </div>
            <div>
              <label className={labelClass}>State *</label>
              <input className={inputClass} value={state} onChange={(e) => handleStateChange(e.target.value)} placeholder="e.g. TX" maxLength={2} />
              <FieldError error={errors.state} />
            </div>
            <div>
              <label className={labelClass}>Zip Code *</label>
              <input className={inputClass} value={zipCode} onChange={(e) => handleZipChange(e.target.value)} placeholder="e.g. 75001" maxLength={5} inputMode="numeric" />
              <FieldError error={errors.zipCode} />
            </div>
            <div>
              <label className={labelClass}>Country</label>
              <input className={inputClass} value={country} onChange={(e) => setCountry(e.target.value)} maxLength={50} />
            </div>
          </div>
          <div className="flex justify-between pt-2">
            <button onClick={goBack} className="btn-secondary px-8 py-2.5">Back</button>
            <button onClick={goNext} className="btn-primary px-8 py-2.5">Next</button>
          </div>
        </div>
      )}

      {/* Spouse Step */}
      {step === 'spouse' && (
        <div className="card p-6 md:p-8 space-y-6">
          <div>
            <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Spouse Information</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">Optional — fill in if applicable.</p>
          </div>

          {/* Name */}
          <div>
            <h3 className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-3">Name</h3>
            {selectedMembershipType.toLowerCase().includes('family') && (
              <p className="text-xs text-amber-600 dark:text-amber-400 mb-3">Spouse first name, last name, and email are required for Family membership.</p>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className={labelClass}>First Name {selectedMembershipType.toLowerCase().includes('family') && <span className="text-red-500">*</span>}</label>
                <input className={inputClass} value={spouseFirstName} onChange={(e) => handleNameChange(e.target.value, setSpouseFirstName)} maxLength={50} />
                <FieldError error={errors.spouseFirstName} />
              </div>
              <div>
                <label className={labelClass}>Middle Name</label>
                <input className={inputClass} value={spouseMiddleName} onChange={(e) => handleNameChange(e.target.value, setSpouseMiddleName)} maxLength={50} />
              </div>
              <div>
                <label className={labelClass}>Last Name {selectedMembershipType.toLowerCase().includes('family') && <span className="text-red-500">*</span>}</label>
                <input className={inputClass} value={spouseLastName} onChange={(e) => handleNameChange(e.target.value, setSpouseLastName)} maxLength={50} />
                <FieldError error={errors.spouseLastName} />
              </div>
            </div>
          </div>

          {/* Contact */}
          <div>
            <h3 className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-3">Contact</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelClass}>Email {selectedMembershipType.toLowerCase().includes('family') && <span className="text-red-500">*</span>}</label>
                <input className={inputClass} type="email" value={spouseEmail} onChange={(e) => handleEmailChange(e.target.value, setSpouseEmail)} maxLength={100} />
                <FieldError error={errors.spouseEmail} />
              </div>
              <div>
                <label className={labelClass}>Phone</label>
                <input className={inputClass} type="tel" value={spousePhone} onChange={(e) => handlePhoneChange(e.target.value, setSpousePhone)} placeholder="(xxx)-xxx-xxxx" />
                <FieldError error={errors.spousePhone} />
              </div>
            </div>
          </div>

          {/* Background */}
          <div>
            <h3 className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-3">Background</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelClass}>Native Place</label>
                <input className={inputClass} value={spouseNativePlace} onChange={(e) => setSpouseNativePlace(e.target.value)} maxLength={100} />
              </div>
              <div>
                <label className={labelClass}>Company</label>
                <input className={inputClass} value={spouseCompany} onChange={(e) => setSpouseCompany(e.target.value)} maxLength={100} />
              </div>
              <div>
                <label className={labelClass}>College</label>
                <input className={inputClass} value={spouseCollege} onChange={(e) => setSpouseCollege(e.target.value)} maxLength={100} />
              </div>
              <div>
                <label className={labelClass}>Qualifying Degree</label>
                <input className={inputClass} value={spouseQualifyingDegree} onChange={(e) => setSpouseQualifyingDegree(e.target.value)} placeholder="e.g. B.Tech, M.S." maxLength={100} />
              </div>
            </div>
          </div>

          <div className="flex justify-between pt-2">
            <button onClick={goBack} className="btn-secondary px-8 py-2.5">Back</button>
            <button onClick={goNext} className="btn-primary px-8 py-2.5">Next</button>
          </div>
        </div>
      )}

      {/* Children Step */}
      {step === 'children' && (
        <div className="card p-6 md:p-8 space-y-6">
          <div>
            <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Children</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">Optional — add children if applicable.</p>
          </div>
          {children.map((child, i) => (
            <div key={i} className="border border-gray-200 dark:border-gray-700 rounded-lg p-4 md:p-5 space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-gray-700 dark:text-gray-300">Child {i + 1}</span>
                <button onClick={() => removeChild(i)} className="text-red-500 hover:text-red-700 p-1">
                  <HiOutlineTrash className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className={labelClass}>Name</label>
                  <input className={inputClass} value={child.name} onChange={(e) => updateChild(i, 'name', e.target.value.replace(/[^a-zA-Z\s'.,-]/g, '').slice(0, 100))} placeholder="Child's full name" maxLength={100} />
                </div>
                <div>
                  <label className={labelClass}>Birth Month</label>
                  <select
                    className={inputClass}
                    value={child.dateOfBirth?.slice(5, 7) || ''}
                    onChange={(e) => {
                      const yr = child.dateOfBirth?.slice(0, 4) || '0000';
                      updateChild(i, 'dateOfBirth', e.target.value ? `${yr}-${e.target.value}` : '');
                    }}
                  >
                    <option value="">Month</option>
                    {['01','02','03','04','05','06','07','08','09','10','11','12'].map((m, idx) => (
                      <option key={m} value={m}>{['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][idx]}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelClass}>Birth Year</label>
                  <select
                    className={inputClass}
                    value={child.dateOfBirth?.slice(0, 4) === '0000' ? '' : (child.dateOfBirth?.slice(0, 4) || '')}
                    onChange={(e) => {
                      const mo = child.dateOfBirth?.slice(5, 7) || '01';
                      updateChild(i, 'dateOfBirth', e.target.value ? `${e.target.value}-${mo}` : '');
                    }}
                  >
                    <option value="">Year</option>
                    {Array.from({ length: 30 }, (_, idx) => new Date().getFullYear() - idx).map((y) => (
                      <option key={y} value={y}>{y}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelClass}>Sex</label>
                  <select className={inputClass} value={child.sex} onChange={(e) => updateChild(i, 'sex', e.target.value)}>
                    <option value="">Select</option>
                    <option value="Male">Male</option>
                    <option value="Female">Female</option>
                  </select>
                </div>
                <div>
                  <label className={labelClass}>Grade</label>
                  <input className={inputClass} value={child.grade} onChange={(e) => updateChild(i, 'grade', e.target.value.slice(0, 20))} placeholder="e.g. 5th" maxLength={20} />
                </div>
              </div>
            </div>
          ))}
          <button
            onClick={addChild}
            className="flex items-center gap-2 text-sm font-medium text-primary-600 dark:text-primary-400 hover:text-primary-700 dark:hover:text-primary-300 py-2"
          >
            <HiOutlinePlus className="w-4 h-4" /> Add Child
          </button>
          <div className="flex justify-between pt-2">
            <button onClick={goBack} className="btn-secondary px-8 py-2.5">Back</button>
            <button onClick={goNext} className="btn-primary px-8 py-2.5">Next</button>
          </div>
        </div>
      )}

      {/* Sponsor Step */}
      {step === 'sponsor' && (
        <div className="card p-6 md:p-8 space-y-6">
          <div>
            <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Sponsoring Member Details</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">Provide details of an existing MEANT member who is sponsoring your application.</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className={labelClass}>Sponsor Name *</label>
              <input className={inputClass} value={sponsorName} onChange={(e) => handleNameChange(e.target.value, setSponsorName)} placeholder="Full name of sponsoring member" maxLength={100} />
              <FieldError error={errors.sponsorName} />
            </div>
            <div>
              <label className={labelClass}>Sponsor Email *</label>
              <input className={inputClass} type="email" value={sponsorEmail} onChange={(e) => handleEmailChange(e.target.value, setSponsorEmail)} placeholder="sponsor@example.com" maxLength={100} />
              <FieldError error={errors.sponsorEmail} />
            </div>
            <div>
              <label className={labelClass}>Sponsor Phone *</label>
              <input className={inputClass} type="tel" value={sponsorPhone} onChange={(e) => handlePhoneChange(e.target.value, setSponsorPhone)} placeholder="(xxx)-xxx-xxxx" />
              <FieldError error={errors.sponsorPhone} />
            </div>
          </div>
          <div className="flex justify-between pt-2">
            <button onClick={goBack} className="btn-secondary px-8 py-2.5">Back</button>
            <button onClick={goNext} className="btn-primary px-8 py-2.5">Next</button>
          </div>
        </div>
      )}

      {/* Review Step */}
      {step === 'review' && (
        <div className="card p-6 md:p-8 space-y-6">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Review Your Application</h2>

          {submitError && (
            <div className="bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-700 rounded-lg p-4">
              <p className="text-sm text-red-700 dark:text-red-300">{submitError}</p>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
            {/* Personal */}
            <div>
              <h3 className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-2">Personal</h3>
              <div className="bg-gray-50 dark:bg-gray-800 rounded-lg p-4 text-sm space-y-1.5">
                <p><span className="text-gray-500">Name:</span> {firstName} {middleName} {lastName}</p>
                <p><span className="text-gray-500">Email:</span> {email}</p>
                <p><span className="text-gray-500">Phone:</span> {phone || cellPhone || homePhone || '-'}</p>
                {qualifyingDegree && <p><span className="text-gray-500">Degree:</span> {qualifyingDegree}</p>}
                {college && <p><span className="text-gray-500">College:</span> {college}</p>}
                {employer && <p><span className="text-gray-500">Employer:</span> {employer}</p>}
                {jobTitle && <p><span className="text-gray-500">Job Title:</span> {jobTitle}</p>}
                {nativePlace && <p><span className="text-gray-500">Native Place:</span> {nativePlace}</p>}
              </div>
            </div>

            {/* Address */}
            <div>
              <h3 className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-2">Address</h3>
              <div className="bg-gray-50 dark:bg-gray-800 rounded-lg p-4 text-sm space-y-1.5">
                <p>{street}{street2 ? `, ${street2}` : ''}</p>
                <p>{city}, {state} {zipCode}</p>
                <p>{country}</p>
              </div>
            </div>

            {/* Spouse */}
            {spouseFirstName && (
              <div>
                <h3 className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-2">Spouse</h3>
                <div className="bg-gray-50 dark:bg-gray-800 rounded-lg p-4 text-sm space-y-1.5">
                  <p><span className="text-gray-500">Name:</span> {spouseFirstName} {spouseMiddleName} {spouseLastName}</p>
                  {spouseEmail && <p><span className="text-gray-500">Email:</span> {spouseEmail}</p>}
                  {spousePhone && <p><span className="text-gray-500">Phone:</span> {spousePhone}</p>}
                </div>
              </div>
            )}

            {/* Sponsor */}
            {sponsorName && (
              <div>
                <h3 className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-2">Sponsoring Member</h3>
                <div className="bg-gray-50 dark:bg-gray-800 rounded-lg p-4 text-sm space-y-1.5">
                  <p><span className="text-gray-500">Name:</span> {sponsorName}</p>
                  {sponsorEmail && <p><span className="text-gray-500">Email:</span> {sponsorEmail}</p>}
                  {sponsorPhone && <p><span className="text-gray-500">Phone:</span> {sponsorPhone}</p>}
                </div>
              </div>
            )}
          </div>

          {/* Children */}
          {children.filter((c) => c.name).length > 0 && (
            <div>
              <h3 className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-2">Children</h3>
              <div className="bg-gray-50 dark:bg-gray-800 rounded-lg p-4 text-sm space-y-1.5">
                {children.filter((c) => c.name).map((c, i) => (
                  <p key={i}>{c.name} {(c.dateOfBirth ? calculateAge(c.dateOfBirth) : c.age) ? `(Age: ${c.dateOfBirth ? calculateAge(c.dateOfBirth) : c.age})` : ''} {c.sex ? `- ${c.sex}` : ''} {c.grade ? `- Grade: ${c.grade}` : ''}</p>
                ))}
              </div>
            </div>
          )}

          {/* Membership Type & Cost */}
          {(selectedMembershipType || membershipCost > 0) && (
            <div className="bg-primary-50 dark:bg-primary-900/20 border border-primary-200 dark:border-primary-700 rounded-lg p-4">
              {selectedMembershipType && (
                <p className="text-sm text-primary-700 dark:text-primary-300">
                  Membership Type: <span className="font-semibold">{selectedMembershipType}</span>
                </p>
              )}
              {membershipCost > 0 && (
                <p className="text-sm text-primary-700 dark:text-primary-300">
                  Membership Fee: <span className="font-semibold">${membershipCost}</span>
                </p>
              )}
              {membershipCost > 0 && PAYMENTS_ENABLED && (
                <p className="text-xs text-primary-600 dark:text-primary-400 mt-1">
                  Payment will be collected in the next step.
                </p>
              )}
            </div>
          )}

          <div className="flex justify-between pt-2">
            <button onClick={goBack} className="btn-secondary px-8 py-2.5">Back</button>
            {membershipCost > 0 && PAYMENTS_ENABLED ? (
              <button onClick={goNext} className="btn-primary px-8 py-2.5">Proceed to Payment</button>
            ) : (
              <button onClick={handleSkipPayment} disabled={submitting} className="btn-primary px-8 py-2.5">
                {submitting ? 'Submitting...' : 'Submit Application'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Payment Step */}
      {step === 'payment' && (
        <div className="space-y-4">
          {submitError && (
            <div className="bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-700 rounded-lg p-3">
              <p className="text-sm text-red-700 dark:text-red-300">{submitError}</p>
            </div>
          )}

          {submitting ? (
            <div className="card p-6 text-center">
              <div className="w-8 h-8 border-4 border-primary-600 border-t-transparent rounded-full animate-spin mx-auto" />
              <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">Submitting your application...</p>
            </div>
          ) : (
            <PaymentForm
              amount={membershipCost}
              eventId="membership"
              eventName="MEANT Membership"
              payerName={`${firstName} ${lastName}`.trim()}
              payerEmail={email}
              onSuccess={handleSubmitAfterPayment}
              onCancel={handleSkipPayment}
              paypalFeePercent={feeSettings.paypalFeePercent}
              paypalFeeFixed={feeSettings.paypalFeeFixed}
              zelleEmail={feeSettings.zelleEmail}
              zellePhone={feeSettings.zellePhone}
              providers={['paypal', 'zelle']}
            />
          )}

          {!submitting && (
            <div className="text-center">
              <button onClick={goBack} className="text-sm text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 underline">
                Back to Review
              </button>
            </div>
          )}
        </div>
      )}

      {/* Success Step */}
      {step === 'success' && (() => {
        const isZelleMembership = paymentInfo?.method === 'zelle';
        return (
          <div className="card p-8 text-center space-y-4">
            {isZelleMembership ? (
              <HiOutlineExclamationTriangle className="w-16 h-16 text-amber-500 mx-auto" />
            ) : (
              <HiOutlineCheckCircle className="w-16 h-16 text-green-500 mx-auto" />
            )}
            <h2 className="text-xl font-semibold text-gray-900 dark:text-gray-100">
              {isZelleMembership ? 'Application On Hold' : 'Application Submitted!'}
            </h2>
            {isZelleMembership ? (
              <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-lg p-4 text-left">
                <p className="text-sm text-amber-700 dark:text-amber-300">
                  Your Zelle payment is being verified. Your membership application will be processed once the committee confirms the payment, typically within <strong>1 business day</strong>. Until then, your application is <strong>on hold</strong>.
                </p>
              </div>
            ) : (
              <p className="text-gray-600 dark:text-gray-400">
                Thank you for applying for MEANT membership. Your application has been received and will be reviewed by the Board of Directors.
              </p>
            )}
            <p className="text-sm text-gray-500 dark:text-gray-400">
              You will receive an email confirmation shortly, and another once your application has been approved by the Board of Directors.
            </p>
            <a
              href="/"
              className="inline-block mt-4 btn-primary px-6"
            >
              Return Home
            </a>
          </div>
        );
      })()}
    </PublicLayout>
  );
}
