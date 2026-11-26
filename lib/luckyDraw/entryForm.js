// Rules for the entry forms (the counter's Add entry sheet and the customer's QR form). Pure and
// client-safe; the API repeats them (entryService).
const MOBILE = /^[0-9]{10}$/;
const AMOUNT = /^\d+(\.\d{1,2})?$/;
// Deliberately loose: one @, no spaces, a dot in the domain. The inbox is the real check.
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const MAX_EMAIL_LENGTH = 254;

export const isEmail = (value) => {
  const email = String(value ?? '').trim();
  return email.length <= MAX_EMAIL_LENGTH && EMAIL_PATTERN.test(email);
};

export const blankEntryForm = (storeId = '') => ({ customerName: '', customerMobile: '', customerEmail: '', billAmount: '', storeId, consent: false });

export const entryFieldId = (key) => `ld-entry-${key}`;

function contactErrors(form, errors) {
  const name = form.customerName.trim();
  if (!name) errors.customerName = 'Enter the full name.';
  else if (name.length < 2) errors.customerName = 'Use at least 2 characters.';

  if (!form.customerMobile) errors.customerMobile = 'Enter the mobile number.';
  else if (!MOBILE.test(form.customerMobile)) errors.customerMobile = 'Enter a 10-digit number.';

  // Optional; checked only when something was typed.
  const email = String(form.customerEmail ?? '').trim();
  if (email && !isEmail(email)) errors.customerEmail = 'Enter an email like name@example.com, or leave it empty.';
}

/** Problems with the Add entry sheet, keyed by field, in the order the fields appear. */
export function entryFormErrors(form, { minBillAmount = 0, needsStore = false } = {}) {
  const errors = {};
  contactErrors(form, errors);

  const bill = String(form.billAmount ?? '').trim().replace(/,/g, '');
  if (!bill) errors.billAmount = 'Enter the bill amount.';
  else if (!AMOUNT.test(bill)) errors.billAmount = 'Enter the amount in rupees, like 1500.';
  else if (Number(bill) < minBillAmount) errors.billAmount = `Bills of ₹${minBillAmount.toLocaleString('en-IN')} or more can enter this draw.`;

  if (needsStore && !form.storeId) errors.storeId = 'Choose the store this bill is from.';
  if (!form.consent) errors.consent = 'Confirm the customer agreed to take part in this draw.';
  return errors;
}

/** What POST /api/lucky-draws/campaigns/:id/entries expects. */
export function entryBody(form) {
  const body = {
    customerName: form.customerName.trim(),
    customerMobile: form.customerMobile,
    customerEmail: form.customerEmail.trim(),
    billAmount: Number(String(form.billAmount).trim().replace(/,/g, '')),
    consent: form.consent,
  };
  if (form.storeId) body.storeId = form.storeId;
  return body;
}

/** What's wrong with a typed bill amount ("" when it's fine). */
export function billAmountError(value, minBillAmount = 0) {
  const bill = String(value ?? '').trim().replace(/,/g, '');
  if (!bill) return 'Enter the bill amount.';
  if (!AMOUNT.test(bill)) return 'Enter the amount in rupees, like 1500.';
  if (Number(bill) <= 0) return 'Enter the amount on your bill.';
  if (Number(bill) < minBillAmount) return `Bills of ₹${minBillAmount.toLocaleString('en-IN')} or more can enter this draw.`;
  return '';
}

/** A typed bill amount as a number ("1,500" → 1500). */
export const parseBillAmount = (value) => Number(String(value ?? '').trim().replace(/,/g, ''));

/**
 * The customer's QR form: full name and mobile (required), email (optional), gender and date of
 * birth only when the owner switched them on, the bill amount when the draw gives one entry per
 * bill, participation consent (required) and marketing consent (optional, separate).
 */
export const blankQrEntryForm = () => ({
  customerName: '',
  customerMobile: '',
  customerEmail: '',
  billAmount: '',
  gender: '',
  dateOfBirth: '',
  consent: false,
  marketingConsent: false,
});

export const qrFieldId = (key) => `ld-qr-${key}`;

export const GENDER_OPTIONS = [
  { value: 'female', label: 'Female' },
  { value: 'male', label: 'Male' },
  { value: 'other', label: 'Other' },
  { value: 'prefer_not_to_say', label: 'Prefer not to say' },
];

export function qrEntryFormErrors(form, { customerFields = {}, emailRequired = false, perBill = false, minBillAmount = 0 } = {}) {
  const errors = {};
  contactErrors(form, errors);
  if (perBill) {
    const billError = billAmountError(form.billAmount, minBillAmount);
    if (billError) errors.billAmount = billError;
  }
  // The verification code is emailed, so the email is needed then.
  if (emailRequired && !errors.customerEmail && !String(form.customerEmail ?? '').trim()) errors.customerEmail = 'Enter your email address.';
  if (customerFields.gender === 'required' && !form.gender) errors.gender = 'Choose one.';
  if (customerFields.dateOfBirth === 'required' && !form.dateOfBirth) errors.dateOfBirth = 'Enter your date of birth.';
  if (form.dateOfBirth && Number.isNaN(new Date(form.dateOfBirth).getTime())) errors.dateOfBirth = 'Enter a valid date.';
  else if (form.dateOfBirth && new Date(form.dateOfBirth) > new Date()) errors.dateOfBirth = 'Enter a date in the past.';
  if (!form.consent) errors.consent = 'Tick this box to enter the draw.';
  return errors;
}

/** What POST /api/customer/lucky-draw/participate expects from the form (plus accessToken, otp). */
export function qrEntryBody(form, { customerFields = {}, perBill = false } = {}) {
  const body = {
    customerName: form.customerName.trim(),
    customerMobile: form.customerMobile,
    customerEmail: form.customerEmail.trim() || null,
    consent: form.consent === true,
    marketingConsent: form.marketingConsent === true,
  };
  if (perBill) body.billAmount = parseBillAmount(form.billAmount);
  if (customerFields.gender && customerFields.gender !== 'off' && form.gender) body.gender = form.gender;
  if (customerFields.dateOfBirth && customerFields.dateOfBirth !== 'off' && form.dateOfBirth) body.dateOfBirth = form.dateOfBirth;
  return body;
}
