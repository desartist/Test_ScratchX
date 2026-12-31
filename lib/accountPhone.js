/** "+91 98765 43210", "919876543210", "09876543210" -> "9876543210"; null when it isn't an Indian mobile number. */
export function tenDigitPhone(value) {
  const digits = String(value ?? '').replace(/\D/g, '');
  const number = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits.length === 11 && digits.startsWith('0') ? digits.slice(1) : digits;
  return /^[1-9]\d{9}$/.test(number) ? number : null;
}

/** "+91 ••••• ••210": enough to recognise your own number, no more. */
export const maskedAccountPhone = (value) => {
  const number = tenDigitPhone(value);
  return number ? `+91 ••••• ••${number.slice(-3)}` : null;
};
