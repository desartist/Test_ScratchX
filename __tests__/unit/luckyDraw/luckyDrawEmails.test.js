import { renderEmail } from '@/lib/emailService';

const base = {
  campaignName: 'Diwali Draw',
  entryCode: 'SX-2K26-482125',
  storeName: 'Test Store',
  storeCity: 'Mumbai',
  customerName: 'Asha Verma',
  registeredAt: new Date('2026-11-25T10:00:00Z'),
  drawDate: new Date('2026-12-25T10:00:00Z'),
  campaignId: '64b0c0c0c0c0c0c0c0c0c0c0',
};

describe('Lucky Draw entry confirmation email', () => {
  const appUrl = process.env.APP_URL;
  afterEach(() => {
    if (appUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = appUrl;
  });

  it('shows the Entry ID, greets the customer and lists the details', () => {
    const { subject, html, text } = renderEmail('luckyDrawEntry', base);
    expect(subject).toBe("You're in the Diwali Draw lucky draw · Entry ID SX-2K26-482125");
    expect(html).toContain('SX-2K26-482125');
    expect(html).toContain('Hi Asha, your entry is confirmed.');
    expect(html).toContain('Registering does not mean you have won a prize.');
    for (const value of ['Asha Verma', 'Test Store', 'Mumbai']) expect(html).toContain(value);
    expect(text).toContain('Your Lucky Draw Entry ID: SX-2K26-482125');
    expect(text).toContain('Store: Test Store');
  });

  it('escapes names typed by owners and customers', () => {
    const { html } = renderEmail('luckyDrawEntry', { ...base, campaignName: '<b>Win</b>', customerName: 'A <script>x</script>', storeName: 'Tom & Jerry' });
    expect(html).not.toContain('<b>Win</b>');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;b&gt;Win&lt;/b&gt;');
    expect(html).toContain('Tom &amp; Jerry');
  });

  it('links to the results page only when the app address is set', () => {
    process.env.APP_URL = 'https://app.example.com/';
    expect(renderEmail('luckyDrawEntry', base).html).toContain('href="https://app.example.com/lucky-draw/64b0c0c0c0c0c0c0c0c0c0c0/reveal"');
    delete process.env.APP_URL;
    expect(renderEmail('luckyDrawEntry', base).html).not.toContain('/reveal"');
  });

  it('shows the bill amount for one-entry-per-bill draws', () => {
    expect(renderEmail('luckyDrawEntry', { ...base, billAmount: 1500 }).html).toContain('₹1,500');
    expect(renderEmail('luckyDrawEntry', base).html).not.toContain('Bill amount');
  });

  it('falls back to the entry number for entries without an id', () => {
    const { html } = renderEmail('luckyDrawEntry', { ...base, entryCode: null, entryNumber: 12, customerName: null });
    expect(html).toContain('#12');
    expect(html).toContain('Your entry is confirmed.');
  });
});

describe('Lucky Draw winner email', () => {
  const winner = {
    campaignName: 'Diwali Draw',
    rank: 1,
    prizeDescription: 'Smart TV',
    prizeValue: 25000,
    claimCode: 'SX-2K26-731904',
    expiresAt: new Date('2026-12-09T10:00:00Z'),
    customerName: 'Asha Verma',
    entryCode: 'SX-2K26-482125',
    storeName: 'Test Store',
    campaignId: '64b0c0c0c0c0c0c0c0c0c0c0',
    collectAt: ['Test Store, Mumbai', 'Bandra Outlet, Mumbai'],
  };

  it('congratulates the winner and shows the prize, claim code and where to collect', () => {
    const { subject, html, text } = renderEmail('luckyDrawWinner', winner);
    expect(subject).toBe('🎉 You won the Grand Prize in Diwali Draw');
    expect(html).toContain('Congratulations, Asha!');
    expect(html).toContain('SX-2K26-731904');
    expect(html).toContain('Worth ₹25,000');
    expect(html).toContain('How to collect your prize');
    for (const store of winner.collectAt) expect(html).toContain(store);
    expect(html).toContain('Keep this code private.');
    expect(text).toContain('Your claim code: SX-2K26-731904');
    expect(text).toContain('Collect at: Test Store, Mumbai, Bandra Outlet, Mumbai');
  });

  it('names lower prizes by level and still works with only the old fields', () => {
    const { subject, html } = renderEmail('luckyDrawWinner', {
      campaignName: 'Diwali Draw', rank: 4, prizeDescription: 'Voucher', claimCode: 'ABCD2345', expiresAt: new Date('2026-12-09T10:00:00Z'),
    });
    expect(subject).toBe('🎉 You won the 4th Prize in Diwali Draw');
    expect(html).toContain('Congratulations!');
    expect(html).not.toContain('Worth');
    expect(html).not.toContain('Collect at');
  });

  it('escapes names typed by owners and customers', () => {
    const { html } = renderEmail('luckyDrawWinner', { ...winner, prizeDescription: '<img src=x onerror=alert(1)>', customerName: 'A <b>B</b>' });
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<b>B</b>');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('with a prize link: a button to the prize page, and no claim code before they claim', () => {
    const claimLink = 'https://app.example.com/lucky-draw/win/abc';
    const { html, text } = renderEmail('luckyDrawWinner', { ...winner, claimLink });
    expect(html).toContain(`href="${claimLink}"`);
    expect(html).toContain('Open my prize');
    expect(text).toContain(claimLink);
    for (const part of [html, text]) {
      expect(part).not.toContain(winner.claimCode);
      expect(part).not.toContain('SMS');
    }
  });
});
