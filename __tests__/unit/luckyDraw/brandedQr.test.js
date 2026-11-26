import { QR_EYE, QR_NAVY, brandedQrImage, brandedQrSvg, svgDataUrl } from '@/lib/luckyDraw/brandedQr';
import { QR_LOGO_PNG } from '@/lib/luckyDraw/qrLogo';

const url = 'https://app.example.com/lucky-draw/64b0c0c0c0c0c0c0c0c0c0c0?token=abc.def';

describe('brandedQrSvg', () => {
  it('draws navy modules, three eyes with orange centres and the ScratchX logo in the middle', () => {
    const svg = brandedQrSvg(url, { size: 800 });
    expect(svg).toMatch(/^<svg [^>]*width="800" height="800"/);
    expect(svg).toContain(`<g fill="${QR_NAVY}">`);
    expect(svg.match(new RegExp(`fill="${QR_EYE}"`, 'g'))).toHaveLength(3);
    expect(svg).toContain(`xlink:href="${QR_LOGO_PNG}"`);
  });

  it('is the same for the same link, and different for another', () => {
    expect(brandedQrSvg(url)).toBe(brandedQrSvg(url));
    expect(brandedQrSvg(url)).not.toBe(brandedQrSvg(`${url}x`));
  });

  it('can be used as an image source', () => {
    expect(svgDataUrl('<svg/>')).toBe(`data:image/svg+xml;base64,${Buffer.from('<svg/>').toString('base64')}`);
  });
});

describe('brandedQrImage', () => {
  it('returns a PNG for download and printing', async () => {
    const image = await brandedQrImage(url, { size: 256 });
    expect(image.format).toBe('png');
    expect(image.dataUrl).toMatch(/^data:image\/png;base64,/);
    const png = Buffer.from(image.dataUrl.split(',')[1], 'base64');
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect(png.readUInt32BE(16)).toBe(256);
  });
});
