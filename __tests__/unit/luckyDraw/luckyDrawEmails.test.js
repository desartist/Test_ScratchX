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
  ticketUrl: 'https://app.example.com/lucky-draw/64b0c0c0c0c0c0c0c0c0c0c0?ticket=abc.def',
  now: new Date('2026-12-01T10:00:00Z'),
};

/** Both names bold in the sentence, and no leftover marks in either version. */
const expectBoldNames = ({ html, text }, names = ['Diwali Draw', 'Test Store']) => {
  for (const name of names) expect(html).toMatch(new RegExp(`<strong[^>]*>${name}</strong>`));
  expect(html + text).not.toMatch(/[\uE000\uE001]/);
  expect(text).not.toContain('<strong');
};

/** The email as one line of plain words, so the owner's sentences can be checked whatever the markup. */
const words = (html) => html.replace(/<\/?strong[^>]*>/g, '').replace(/<style[\s\S]*?<\/style>|<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&trade;/g, '™').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const appUrl = process.env.APP_URL;
beforeEach(() => { process.env.APP_URL = 'https://app.example.com/'; });
afterAll(() => {
  if (appUrl === undefined) delete process.env.APP_URL;
  else process.env.APP_URL = appUrl;
});

describe('registration complete (ticket) email', () => {
  it('has the owner\'s wording, the ticket number, date and time, and the ticket link', () => {
    const { subject, html, text } = renderEmail('luckyDrawEntry', base);
    expect(subject).toBe('Your Lucky Draw entry is confirmed! Ticket Number: SX-2K26-482125');
    for (const part of [words(html), text]) {
      for (const line of [
        'Hi Asha Verma,',
        'Thank you for shopping at Test Store and participating in Diwali Draw.',
        'Your Lucky Draw entry is confirmed!',
        'Your Ticket Details',
        'You can view your ticket, explore the prizes and follow the Lucky Draw using the link below.',
        'View My Ticket',
        'We’ll remind you before the draw and notify you if your ticket wins.',
        'Good luck!',
        'Team ScratchX™',
        'Rewarding Every Moment',
      ]) expect(part).toContain(line);
    }
    expect(words(html)).toMatch(/Ticket Number SX-2K26-482125 .*Draw Date 25 December 2026 Draw Time 3:30 pm/);
    expectBoldNames({ html, text });
    expect(html).toContain(`href="${base.ticketUrl}"`);
    expect(text).toContain('• Ticket Number: SX-2K26-482125\n• Draw Date: 25 December 2026\n• Draw Time: 3:30 pm');
    expect(text).toContain(`View My Ticket: ${base.ticketUrl}`);
  });

  it('from the second entry on it also lists all their tickets', () => {
    const { html, text } = renderEmail('luckyDrawEntry', { ...base, ticketCount: 8, tickets: ['SX-2K26-482125', 'SX-2K26-482100'] });
    expect(words(html)).toContain('You now have 8 entries in this Lucky Draw: SX-2K26-482125 New SX-2K26-482100 and 6 more');
    expect(text).toContain('You now have 8 entries in this Lucky Draw: SX-2K26-482125, SX-2K26-482100 and 6 more');
    expect(renderEmail('luckyDrawEntry', base).html).not.toContain('You now have');
  });

  it('promises a reminder only to someone who will still get one', () => {
    const late = renderEmail('luckyDrawEntry', { ...base, now: new Date('2026-12-24T04:31:00Z') }).text; // the day before, 10:01 am in India
    expect(late).not.toContain('remind you');
    expect(late).toContain('We’ll notify you if your ticket wins.');
    expect(renderEmail('luckyDrawEntry', { ...base, now: new Date('2026-12-24T04:29:00Z') }).text).toContain('remind you');
  });

  it('escapes names, and copes with missing details', () => {
    const { html } = renderEmail('luckyDrawEntry', { ...base, campaignName: '<b>Win</b>', customerName: 'A <script>x</script>', storeName: 'Tom & Jerry' });
    expect(html).not.toMatch(/<b>Win<\/b>|<script>/);
    expect(html).toContain('&lt;b&gt;Win&lt;/b&gt;');
    expect(html).toContain('Tom &amp; Jerry');

    delete process.env.APP_URL;
    const bare = renderEmail('luckyDrawEntry', { campaignName: 'Diwali Draw', entryNumber: 12 });
    expect(words(bare.html)).toContain('Hi, Thank you for participating in Diwali Draw.');
    expect(bare.text).toContain('#12');
    expect(bare.html).not.toMatch(/View My Ticket|undefined|Invalid/);
  });
});

describe('reminder email', () => {
  const reminder = { ...base, entryCodes: ['SX-2K26-482125'], moreEntries: 0 };

  it('has the owner\'s wording, the ticket and the draw page link', () => {
    const { subject, html, text } = renderEmail('luckyDrawReminder', reminder);
    expect(subject).toBe('The wait is almost over! Diwali Draw draw: 25 December 2026');
    for (const part of [words(html), text]) {
      for (const line of [
        'Hi Asha Verma,', 'The wait is almost over!', 'Diwali Draw by Test Store is scheduled to take place soon.', 'Draw Details',
        'Visit the campaign page to follow the countdown, explore the prizes and check the results once announced.',
        'View Draw Details', 'Wishing you good luck!', 'Team ScratchX™', 'Rewarding Every Moment',
      ]) expect(part).toContain(line);
    }
    expectBoldNames({ html, text });
    expect(html).toContain(`href="${base.ticketUrl}"`);
    expect(text).toContain('• Draw Date: 25 December 2026\n• Draw Time: 3:30 pm\n• Your Ticket Number: SX-2K26-482125');
  });

  it('lists every ticket of a customer with several', () => {
    const { html } = renderEmail('luckyDrawReminder', { ...reminder, entryCodes: ['SX-2K26-1', 'SX-2K26-2'], moreEntries: 4 });
    expect(words(html)).toContain('Your Ticket Numbers SX-2K26-1 SX-2K26-2 and 4 more');
  });
});

describe('winner email', () => {
  const winner = {
    campaignName: 'Diwali Draw', rank: 1, prizeDescription: 'Smart TV', prizeValue: 25000, claimCode: 'SX-2K26-731904',
    expiresAt: new Date('2027-01-09T10:00:00Z'), customerName: 'Asha Verma', entryCode: 'SX-2K26-482125', storeName: 'Test Store',
    campaignId: base.campaignId, collectAt: ['Test Store, Mumbai', 'Bandra Outlet, Mumbai'],
    claimLink: 'https://app.example.com/lucky-draw/win/abc',
  };

  it('has the owner\'s wording and the claim link, and not the claim code', () => {
    const { subject, html, text } = renderEmail('luckyDrawWinner', winner);
    expect(subject).toBe('🎉 Congratulations, Asha Verma! You’ve Won!');
    for (const part of [words(html), text]) {
      for (const line of [
        '🎉 Congratulations, Asha Verma! You’ve Won!',
        'You’re one of the lucky winners of Diwali Draw by Test Store.',
        'Your reward is waiting for you. Tap below to view your winning details and claim it.',
        'View & Claim My Reward',
        'Thank you for being part of this rewarding experience!',
        'Powered by ScratchX™',
      ]) expect(part).toContain(line);
      expect(part).not.toContain(winner.claimCode);
    }
    expect(words(html)).toMatch(/Your Reward Smart TV Winning Ticket Number SX-2K26-482125 Claim Before 9 Jan 2027/);
    expectBoldNames({ html, text });
    expect(html).toContain(`href="${winner.claimLink}"`);
    expect(text).toContain('Your Reward: Smart TV');
    expect(text).toContain('Winning Ticket Number: SX-2K26-482125\nClaim Before: 9 Jan 2027');
  });

  it('without a link it gives the claim code and the stores; after an SMS it points to the phone', () => {
    const code = renderEmail('luckyDrawWinner', { ...winner, claimLink: null });
    expect(words(code.html)).toContain('Show this claim code at the store to collect it: Test Store, Mumbai, Bandra Outlet, Mumbai. SX-2K26-731904');
    expect(code.text).toContain('Claim code: SX-2K26-731904');
    expect(code.html).toContain('Keep this code private.');
    const phone = renderEmail('luckyDrawWinner', { ...winner, claimLink: null, claimOnPhone: true });
    expect(phone.text).toContain('Open the prize link we sent to your mobile number');
    expect(phone.html + phone.text).not.toContain(winner.claimCode);
  });

  it('escapes names typed by owners and customers', () => {
    const { html } = renderEmail('luckyDrawWinner', { ...winner, prizeDescription: '<img src=x onerror=alert(1)>', customerName: 'A <b>B</b>' });
    expect(html).not.toMatch(/<img src=x|<b>B<\/b>/);
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });
});

describe('email to customers who did not win', () => {
  it('has the owner\'s wording and the results link', () => {
    const { subject, html, text } = renderEmail('luckyDrawNonWinner', base);
    expect(subject).toBe('Diwali Draw: the winners have been announced');
    for (const part of [words(html), text]) {
      for (const line of [
        'Hi Asha Verma,',
        'The Diwali Draw by Test Store has concluded, and the winners have been announced.',
        'Although your ticket wasn’t among the winning entries this time, we’d like to thank you for shopping with Test Store and being part of this rewarding experience.',
        'You can view the complete Lucky Draw results below.', 'View Draw Results',
        'We look forward to rewarding more of your shopping moments.', 'Team ScratchX™', 'Rewarding Every Moment',
      ]) expect(part).toContain(line);
    }
    expectBoldNames({ html, text });
    expect(html.match(/<strong[^>]*>Test Store<\/strong>/g)).toHaveLength(2);
    expect(html).toContain(`href="https://app.example.com/lucky-draw/${base.campaignId}/reveal"`);
  });
});
