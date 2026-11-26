import qrcode from 'qrcode';
import { QR_LOGO_HEIGHT, QR_LOGO_PNG, QR_LOGO_WIDTH } from './qrLogo.js';

// ScratchX brand colours (navy and orange); the logo in the middle is public/Logo.webp (./qrLogo).
export const QR_NAVY = '#010f44';
export const QR_ORANGE = '#ef9e1b';
// The eye centres use a slightly deeper orange: the bright brand orange reads as mid-grey to a
// scanner and broke detection of the eyes (tested with Apple's QR detectors); this one scans like
// navy and still looks like the brand.
export const QR_EYE = '#d9800a';

const r2 = (n) => Math.round(n * 1000) / 1000;

/**
 * A ScratchX-branded QR code as SVG: navy soft-cornered modules, navy finder "eyes" with orange
 * centres (QR_EYE), and the ScratchX logo in a white badge in the middle. Error correction is H (up to
 * 30% of the code can be covered), and the badge covers well under that, so it still scans.
 */
export function brandedQrSvg(text, { size = 1024, margin = 3 } = {}) {
  const qr = qrcode.create(String(text), { errorCorrectionLevel: 'H' });
  const n = qr.modules.size;
  const dark = (row, col) => qr.modules.data[row * n + col] === 1;
  const total = n + margin * 2;

  // The three finder patterns (7 x 7) are drawn as shapes, not module by module.
  const finders = [[0, 0], [0, n - 7], [n - 7, 0]];
  const inFinder = (row, col) => finders.some(([fr, fc]) => row >= fr && row < fr + 7 && col >= fc && col < fc + 7);

  // The logo badge: about a quarter of the code's width (6% of its area), centred, with a module of clear space around it.
  let badge = Math.round(n * 0.24);
  if ((n - badge) % 2) badge += 1;
  const badgeStart = (n - badge) / 2;
  const inBadge = (row, col) => row >= badgeStart - 1 && row < badgeStart + badge + 1 && col >= badgeStart - 1 && col < badgeStart + badge + 1;

  const modules = [];
  for (let row = 0; row < n; row += 1) {
    for (let col = 0; col < n; col += 1) {
      if (!dark(row, col) || inFinder(row, col) || inBadge(row, col)) continue;
      // Nearly touching squares with soft corners: on brand, and (tested against Apple's QR
      // detectors with small, faded and blurry prints) as easy to scan as a plain code, unlike dots.
      modules.push(`<rect x="${col + margin + 0.02}" y="${row + margin + 0.02}" width="0.96" height="0.96" rx="0.3"/>`);
    }
  }

  const eyes = finders
    .map(([fr, fc]) => {
      const x = fc + margin;
      const y = fr + margin;
      return `<rect x="${x}" y="${y}" width="7" height="7" rx="2" fill="${QR_NAVY}"/>`
        + `<rect x="${x + 1}" y="${y + 1}" width="5" height="5" rx="1.4" fill="#ffffff"/>`
        + `<rect x="${x + 2}" y="${y + 2}" width="3" height="3" rx="0.9" fill="${QR_EYE}"/>`;
    })
    .join('');

  // The logo keeps its own shape (QR_LOGO_WIDTH x QR_LOGO_HEIGHT), centred in the badge.
  const bx = badgeStart + margin;
  const inner = badge * 0.92;
  const logoW = QR_LOGO_WIDTH >= QR_LOGO_HEIGHT ? inner : (inner * QR_LOGO_WIDTH) / QR_LOGO_HEIGHT;
  const logoH = (logoW * QR_LOGO_HEIGHT) / QR_LOGO_WIDTH;
  const logo = `<rect x="${r2(bx)}" y="${r2(bx)}" width="${badge}" height="${badge}" rx="${r2(badge * 0.24)}" fill="#ffffff"/>`
    + `<image x="${r2(bx + (badge - logoW) / 2)}" y="${r2(bx + (badge - logoH) / 2)}" width="${r2(logoW)}" height="${r2(logoH)}" xlink:href="${QR_LOGO_PNG}"/>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${size}" height="${size}" viewBox="0 0 ${total} ${total}" shape-rendering="geometricPrecision">`
    + `<rect width="${total}" height="${total}" fill="#ffffff"/>`
    + `<g fill="${QR_NAVY}">${modules.join('')}</g>${eyes}${logo}</svg>`;
}

export const svgDataUrl = (svg) => `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;

/**
 * The branded QR as a PNG data URL (for Download PNG and printing). Falls back to the SVG when the
 * image library isn't available on the server, so the QR always shows: { dataUrl, format }.
 */
export async function brandedQrImage(text, { size = 1024 } = {}) {
  const svg = brandedQrSvg(text, { size });
  try {
    const { default: sharp } = await import('sharp');
    const png = await sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toBuffer();
    return { dataUrl: `data:image/png;base64,${png.toString('base64')}`, format: 'png' };
  } catch {
    return { dataUrl: svgDataUrl(svg), format: 'svg' };
  }
}
