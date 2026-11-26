import { billAmountError, blankEntryForm, blankQrEntryForm, entryBody, entryFieldId, entryFormErrors, isEmail, qrEntryBody, qrEntryFormErrors, qrFieldId } from '@/lib/luckyDraw/entryForm';

const filled = (o = {}) => ({
  ...blankEntryForm('s1'),
  customerName: 'Ravi Kumar',
  customerMobile: '9811111111',
  customerEmail: 'ravi@example.com',
  billAmount: '1,500',
  consent: true,
  ...o,
});

describe('entryFormErrors', () => {
  it('reports every missing field, in the order they appear', () => {
    const errors = entryFormErrors(blankEntryForm(), { minBillAmount: 0, needsStore: true });
    expect(errors).toEqual({
      customerName: 'Enter the full name.',
      customerMobile: 'Enter the mobile number.',
      billAmount: 'Enter the bill amount.',
      storeId: 'Choose the store this bill is from.',
      consent: 'Confirm the customer agreed to take part in this draw.',
    });
    // Email is optional, so an empty one is not an error.
    expect(Object.keys(errors)).toEqual(['customerName', 'customerMobile', 'billAmount', 'storeId', 'consent']);
  });

  it('checks the name, number, email, amount and minimum', () => {
    expect(entryFormErrors(filled({ customerName: 'R', customerMobile: '98111', customerEmail: 'ravi@', billAmount: '12abc' }))).toEqual({
      customerName: 'Use at least 2 characters.',
      customerMobile: 'Enter a 10-digit number.',
      customerEmail: 'Enter an email like name@example.com, or leave it empty.',
      billAmount: 'Enter the amount in rupees, like 1500.',
    });
    expect(entryFormErrors(filled({ billAmount: '999' }), { minBillAmount: 1000 })).toEqual({ billAmount: 'Bills of ₹1,000 or more can enter this draw.' });
    expect(entryFormErrors(filled({ billAmount: '1000' }), { minBillAmount: 1000 })).toEqual({});
    expect(entryFormErrors(filled({ billAmount: '1250.50' }), { minBillAmount: 1000 })).toEqual({});
  });

  it('needs a store only when there are several', () => {
    expect(entryFormErrors(filled({ storeId: '' }), { needsStore: false })).toEqual({});
    expect(entryFormErrors(filled({ storeId: '' }), { needsStore: true })).toEqual({ storeId: 'Choose the store this bill is from.' });
  });
});

describe('qrEntryFormErrors', () => {
  const ok = { ...blankQrEntryForm(), customerName: 'Rina Kapoor', customerMobile: '9822012345', consent: true };

  it('asks for the full name, mobile and the tick; email is optional; no bill unless the draw is per bill', () => {
    expect(qrEntryFormErrors(blankQrEntryForm())).toEqual({
      customerName: 'Enter the full name.',
      customerMobile: 'Enter the mobile number.',
      consent: 'Tick this box to enter the draw.',
    });
    expect(qrEntryFormErrors(ok)).toEqual({});
    expect(qrEntryFormErrors({ ...ok, customerEmail: 'rina@' })).toHaveProperty('customerEmail');
    expect(qrEntryBody(ok)).not.toHaveProperty('billAmount');
    expect(blankQrEntryForm()).toMatchObject({ consent: false, marketingConsent: false });
    expect(qrFieldId('customerEmail')).toBe('ld-qr-customerEmail');
  });

  it('asks for the bill amount in a one-entry-per-bill draw, at least the minimum', () => {
    const perBill = { perBill: true, minBillAmount: 500 };
    expect(qrEntryFormErrors(ok, perBill)).toEqual({ billAmount: 'Enter the bill amount.' });
    expect(qrEntryFormErrors({ ...ok, billAmount: 'abc' }, perBill)).toEqual({ billAmount: 'Enter the amount in rupees, like 1500.' });
    expect(qrEntryFormErrors({ ...ok, billAmount: '0' }, perBill)).toEqual({ billAmount: 'Enter the amount on your bill.' });
    expect(qrEntryFormErrors({ ...ok, billAmount: '499' }, perBill)).toEqual({ billAmount: 'Bills of ₹500 or more can enter this draw.' });
    expect(qrEntryFormErrors({ ...ok, billAmount: '1,500' }, perBill)).toEqual({});
    expect(qrEntryBody({ ...ok, billAmount: '1,500' }, { perBill: true })).toMatchObject({ billAmount: 1500 });
    expect(billAmountError('750.50', 500)).toBe('');
  });

  it('asks for gender and date of birth only when the owner made them required', () => {
    expect(qrEntryFormErrors(ok, { customerFields: { gender: 'optional', dateOfBirth: 'optional' } })).toEqual({});
    expect(qrEntryFormErrors(ok, { customerFields: { gender: 'required', dateOfBirth: 'required' } })).toEqual({
      gender: 'Choose one.',
      dateOfBirth: 'Enter your date of birth.',
    });
    expect(qrEntryFormErrors({ ...ok, dateOfBirth: '2999-01-01' }, { customerFields: { dateOfBirth: 'optional' } })).toEqual({ dateOfBirth: 'Enter a date in the past.' });
  });
});

describe('qrEntryBody', () => {
  const form = { ...blankQrEntryForm(), customerName: ' Rina ', customerMobile: '9822012345', customerEmail: ' ', gender: 'female', dateOfBirth: '1990-01-01', consent: true, marketingConsent: true };

  it('sends trimmed details, null for an empty email, and both consents separately', () => {
    expect(qrEntryBody(form)).toEqual({ customerName: 'Rina', customerMobile: '9822012345', customerEmail: null, consent: true, marketingConsent: true });
  });

  it('sends gender and date of birth only when the owner asked for them', () => {
    expect(qrEntryBody(form, { customerFields: { gender: 'optional', dateOfBirth: 'off' } })).toMatchObject({ gender: 'female' });
    expect(qrEntryBody(form, { customerFields: { gender: 'optional', dateOfBirth: 'off' } })).not.toHaveProperty('dateOfBirth');
  });
});

describe('isEmail', () => {
  it.each([
    ['rina@example.com', true],
    [' Rina.K+draw@shop.co.in ', true],
    ['rina@example', false],
    ['rina example@x.com', false],
    ['@example.com', false],
    [`${'a'.repeat(250)}@x.com`, false],
  ])('%s -> %s', (value, expected) => {
    expect(isEmail(value)).toBe(expected);
  });
});

describe('entryBody and ids', () => {
  it('sends a trimmed email, a numeric bill and leaves out an empty store', () => {
    expect(entryBody(filled({ customerName: ' Ravi Kumar ', customerEmail: ' ravi@example.com ' }))).toEqual({
      customerName: 'Ravi Kumar',
      customerMobile: '9811111111',
      customerEmail: 'ravi@example.com',
      billAmount: 1500,
      consent: true,
      storeId: 's1',
    });
    expect(entryBody(filled({ storeId: '' }))).not.toHaveProperty('storeId');
    expect(entryFieldId('billAmount')).toBe('ld-entry-billAmount');
  });
});
