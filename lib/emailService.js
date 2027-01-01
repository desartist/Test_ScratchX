/**
 * Email Service
 *
 * Handles all email communications for ScratchX
 * Supports multiple email events (payment, trial, quota, etc)
 */

import nodemailer from 'nodemailer';
import { IS_DEMO, demoSkippedSend } from '@/lib/demoMode';
import EmailLog from '@/models/emailLogModel';
import { reminderOpensAt } from '@/lib/luckyDraw/display';
import { RENEW_LABEL, RENEW_PATH } from '@/lib/planRenewal';

/** Demo Mode: a mail transport that sends nothing (demo.thescratchx.com never emails anyone). */
function demoTransport() {
  return {
    sendMail: async (message) => demoSkippedSend('email', message?.to, message?.subject),
    verify: async () => true,
  };
}

// Configure email transporter (real SMTP — see SMTP_* vars in .env.local)
const transporter = IS_DEMO
  ? demoTransport()
  : nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: parseInt(process.env.SMTP_PORT || '587', 10),
  secure: process.env.SMTP_PORT === '465', // 465 = implicit TLS, 587 = STARTTLS
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

const EMAIL_FROM_ADDRESS = process.env.MAIL_FROM
  ? `${process.env.MAIL_FROM_NAME || 'ScratchX'} <${process.env.MAIL_FROM}>`
  : process.env.SMTP_USER;

// Lucky Draw emails carry names typed by owners and customers, so every value is escaped.
const escapeHtml = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const luckyDrawDate = (date) =>
  new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(date));
const luckyDrawNotice = '<p style="color: #637080; font-size: 13px;">The store may change the draw date. You will always see the latest date on the draw page.</p>';
const luckyDrawBox = (rows) =>
  `<div style="background: #f6f7fc; padding: 16px 20px; border-radius: 12px; margin: 20px 0;">${rows.map(([label, value]) => `<p style="margin: 6px 0;"><strong>${label}:</strong> ${value}</p>`).join('')}</div>`;

// ── Lucky Draw customer emails (ticket, reminder, winner, not a winner) ────────────────────────────────────
// The owner's own wording (2026-12-29) in the look of the customer screens: a store header, the
// orange ticket, a button. Tables and inline styles only (Gmail, Outlook, Apple Mail); every gradient has a solid bgcolor fallback. Every value is escaped.
// Emails can't load the app's Adobe Fonts kit (mail apps block web fonts), so Poppins only where the
// reader has it installed, then the usual system fonts.
const LD_FONT = "font-family: Poppins, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;";
const luckyDrawResultsUrl = (campaignId) =>
  process.env.APP_URL && campaignId ? `${process.env.APP_URL.replace(/\/$/, '')}/lucky-draw/${encodeURIComponent(String(campaignId))}/reveal` : '';

function ldButton(href, label) {
  if (!href) return '';
  return `<tr><td align="center" style="padding:20px 20px 0;">
    <a href="${escapeHtml(href)}" style="display:inline-block; padding:13px 28px; border-radius:12px; background:#ef9e1b; color:#ffffff; font-size:15px; font-weight:700; text-decoration:none; ${LD_FONT}">${label}</a>
  </td></tr>`;
}

/** The page around a Lucky Draw email: background, white card with the store header, footer line. */
function ldShell({ title, preheader, storeName, campaignName, body, footer }) {
  const initials = (storeName || 'S').split(' ').filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  return `
<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title></head>
<body style="margin:0; padding:0; background:#f6f7fd;">
  <div style="display:none; max-height:0; overflow:hidden; opacity:0;">${escapeHtml(preheader)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f6f7fd" style="background:#f6f7fd;">
    <tr><td align="center" style="padding:24px 12px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px; background:#ffffff; border-radius:20px; overflow:hidden; border:1px solid #eceef6; ${LD_FONT}">
        <tr><td style="padding:16px 20px; border-bottom:1px solid #f2f2f2;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
            <td width="42" height="42" align="center" valign="middle" bgcolor="#ef9e1b" style="width:42px; height:42px; border-radius:21px; background:#ef9e1b; color:#ffffff; font-size:15px; font-weight:800; ${LD_FONT}">${escapeHtml(initials)}</td>
            <td style="padding-left:12px; ${LD_FONT}">
              <div style="font-size:15px; font-weight:700; color:#010f44; line-height:1.2;">${escapeHtml(storeName || 'Lucky Draw')}</div>
              <div style="margin-top:2px; font-size:12px; font-weight:700; color:#6b7280;">${escapeHtml(campaignName)}</div>
            </td>
          </tr></table>
        </td></tr>
        ${body}
      </table>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;">
        <tr><td align="center" style="padding:14px 12px 0; font-size:11px; line-height:1.5; color:#9aa1b5; ${LD_FONT}">${footer}</td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;
}

const TM_NAME = 'ScratchX&trade;';
const LD_DATE = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });
const LD_TIME = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const ldDateTime = (date) => (date ? [['Draw Date', LD_DATE.format(new Date(date))], ['Draw Time', LD_TIME.format(new Date(date))]] : []);
const hello = (name) => (String(name || '').trim() ? `Hi ${String(name).trim()},` : 'Hi,');
/** "Diwali Draw by Test Store", or just the draw when the store is not known. */
const drawBy = (campaignName, store) => (store ? `${campaignName} by ${store}` : campaignName);

// Store and draw names are bold in the sentences: `bold()` marks them, ldPara turns the marks into
// <strong> after escaping, and `plain()` drops them for the text version.
const bold = (name) => `\uE000${name}\uE001`;
const plain = (text) => text.replace(/[\uE000\uE001]/g, '');
const boldDrawBy = (campaignName, store) => drawBy(bold(campaignName), store && bold(store));

/** One paragraph (plain text; escaped here, names marked with bold() in bold). */
const ldPara = (text, { top = 14, size = 15, bold = false, center = false } = {}) => `
        <tr><td${center ? ' align="center"' : ''} style="padding:${top}px 24px 0; font-size:${size}px; line-height:1.6; ${bold ? 'font-weight:700; color:#010f44;' : 'color:#4b5563;'} ${LD_FONT}">${escapeHtml(text).replace(/\uE000/g, '<strong style="color:#010f44;">').replace(/\uE001/g, '</strong>')}</td></tr>`;

const ldSignature = `
        <tr><td style="padding:20px 24px 26px; font-size:14px; line-height:1.6; color:#4b5563; ${LD_FONT}">
          <strong style="color:#010f44;">Team ${TM_NAME}</strong><br>Rewarding Every Moment
        </td></tr>`;
const TEXT_SIGNATURE = ['Team ScratchX™', 'Rewarding Every Moment'];

/** Two facts side by side under the ticket, e.g. Draw Date and Draw Time. */
function ldFacts(facts) {
  const width = Math.floor(100 / facts.length);
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
              ${facts.map(([label, value], i) => `<td align="center" width="${width}%" style="padding:14px 4px; ${i ? 'border-left:1px solid #f0e2c0; ' : ''}${LD_FONT}">
                <div style="font-size:12px; color:#8a6d3b;">${escapeHtml(label)}</div>
                <div style="margin-top:3px; font-size:14px; font-weight:700; ${/ /.test(value) ? '' : 'white-space:nowrap; '}color:#010f44;">${escapeHtml(value).replace(/ (am|pm)$/i, '&nbsp;$1')}</div>
              </td>`).join('')}
            </tr></table>`;
}

/** The orange ticket of the customer's ticket screen: a label, big line(s), a line under them, a cream stub. */
function ldTicket({ label, lines, size = 28, nowrap = true, more = 0, sub = '', facts }) {
  return `
        <tr><td style="padding:14px 20px 0;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-radius:18px;">
            <tr><td align="center" bgcolor="#ffa31a" style="padding:24px 12px 22px; border-radius:18px 18px 0 0; background:#ffa31a; background-image:linear-gradient(160deg,#ffcd4a 0%,#ffaa1e 55%,#ff9406 100%); ${LD_FONT}">
              <div style="font-size:12px; font-weight:700; letter-spacing:1.4px; text-transform:uppercase; color:#ffffff;">${escapeHtml(label)}</div>
              ${lines.map((line) => `<div style="margin-top:8px; font-size:${size}px; font-weight:700; line-height:1.2; letter-spacing:0.5px; ${nowrap ? 'white-space:nowrap; ' : ''}color:#ffffff;">${escapeHtml(line)}</div>`).join('')}
              ${more > 0 ? `<div style="margin-top:8px; font-size:13px; font-weight:600; color:#ffffff;">and ${more} more</div>` : ''}
              ${sub ? `<div style="margin-top:12px; font-size:15px; font-weight:700; color:#ffffff;">${escapeHtml(sub)}</div>` : ''}
            </td></tr>
            ${facts.length ? `<tr><td bgcolor="#fdf8ec" style="border-top:2px dashed #f3c877; border-radius:0 0 18px 18px; background:#fdf8ec;">
              ${ldFacts(facts)}
            </td></tr>` : ''}
          </table>
        </td></tr>`;
}

/** All of a customer's tickets in the draw, the new one marked; `more` older ones are only counted. */
function ldTicketList({ codes, newest, more }) {
  return `
        <tr><td style="padding:10px 20px 0;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #e8eaf3; border-radius:14px;">
            ${codes.map((code, i) => `<tr>
              <td style="padding:11px 8px 11px 16px; ${i ? 'border-top:1px solid #eef0f6; ' : ''}font-size:14px; font-weight:600; white-space:nowrap; color:#010f44; ${LD_FONT}">${escapeHtml(code)}</td>
              <td align="right" style="padding:11px 16px 11px 8px; ${i ? 'border-top:1px solid #eef0f6; ' : ''}font-size:12px; font-weight:700; color:#15803d; ${LD_FONT}">${code === newest ? 'New' : '&nbsp;'}</td>
            </tr>`).join('')}
            ${more > 0 ? `<tr><td colspan="2" style="padding:11px 16px; border-top:1px solid #eef0f6; font-size:13px; color:#6b7280; ${LD_FONT}">and ${more} more</td></tr>` : ''}
          </table>
        </td></tr>`;
}

const ldEnteredFooter = (campaignName, store) =>
  `You&rsquo;re receiving this because you entered ${escapeHtml(drawBy(campaignName, store))}. The store may change the draw date; the draw page always shows the latest one.`;

/**
 * Registration complete: the owner's wording (2026-12-29) around the ticket. With `ticketCount` (the
 * customer's 2nd entry on) it also lists all their tickets in the draw.
 */
function luckyDrawEntryEmail(data) {
  const code = data.entryCode || (data.entryNumber ? `#${data.entryNumber}` : '');
  const store = data.storeName || '';
  const now = data.now ? new Date(data.now) : new Date();
  const url = data.ticketUrl || luckyDrawResultsUrl(data.campaignId);
  const count = Number(data.ticketCount) || 1;
  const tickets = count > 1 ? data.tickets || [] : [];
  const more = Math.max(0, count - tickets.length);
  const facts = ldDateTime(data.drawDate);
  // Someone who enters after the reminders have gone out doesn't get one.
  const remind = !!data.drawDate && now < reminderOpensAt(data.drawDate);

  const thanks = `Thank you for ${store ? `shopping at ${bold(store)} and ` : ''}participating in ${bold(data.campaignName)}.`;
  const confirmed = 'Your Lucky Draw entry is confirmed!';
  const nowHave = `You now have ${count.toLocaleString('en-IN')} entries in this Lucky Draw:`;
  const view = 'You can view your ticket, explore the prizes and follow the Lucky Draw using the link below.';
  const promise = remind ? 'We’ll remind you before the draw and notify you if your ticket wins.' : 'We’ll notify you if your ticket wins.';

  const html = ldShell({
    title: confirmed,
    preheader: `Your ticket number is ${code}.${facts.length ? ` Draw: ${facts.map((f) => f[1]).join(', ')}.` : ''}`,
    storeName: store,
    campaignName: data.campaignName,
    body: [
      ldPara(hello(data.customerName), { top: 24, bold: true }),
      ldPara(thanks),
      ldPara(confirmed, { top: 18, size: 20, bold: true }),
      ldPara('Your Ticket Details', { top: 16, bold: true }),
      ldTicket({ label: 'Ticket Number', lines: [code], sub: data.campaignName, facts }),
      tickets.length ? ldPara(nowHave, { top: 20 }) + ldTicketList({ codes: tickets, newest: code, more }) : '',
      url ? ldPara(view, { top: 20 }) + ldButton(url, 'View My Ticket') : '',
      ldPara(promise, { top: 22 }),
      ldPara('Good luck!', { bold: true }),
      ldSignature,
    ].join(''),
    footer: ldEnteredFooter(data.campaignName, store),
  });

  const text = [
    hello(data.customerName), '',
    plain(thanks), '',
    confirmed, '',
    'Your Ticket Details', '',
    `• Ticket Number: ${code}`,
    ...facts.map(([label, value]) => `• ${label}: ${value}`), '',
    ...(tickets.length ? [`${nowHave} ${tickets.join(', ')}${more > 0 ? ` and ${more} more` : ''}`, ''] : []),
    ...(url ? [view, '', `View My Ticket: ${url}`, ''] : []),
    promise, '',
    'Good luck!', '',
    ...TEXT_SIGNATURE,
  ].join('\n');

  return { subject: `Your Lucky Draw entry is confirmed! Ticket Number: ${code}`, html, text };
}

/** The reminder before the draw (drawReminderService), in the owner's wording, with all their tickets. */
function luckyDrawReminderEmail(data) {
  const store = data.storeName || '';
  const codes = data.entryCodes || [];
  const more = Number(data.moreEntries) || 0;
  const label = codes.length + more === 1 ? 'Your Ticket Number' : 'Your Ticket Numbers';
  const url = data.ticketUrl || luckyDrawResultsUrl(data.campaignId);
  const facts = ldDateTime(data.drawDate);
  const headline = 'The wait is almost over!';
  const soon = `${boldDrawBy(data.campaignName, store)} is scheduled to take place soon.`;
  const visit = 'Visit the campaign page to follow the countdown, explore the prizes and check the results once announced.';

  const html = ldShell({
    title: headline,
    preheader: `${data.campaignName}: ${facts.map((f) => f[1]).join(', ')}. ${label}: ${codes.join(', ')}.`,
    storeName: store,
    campaignName: data.campaignName,
    body: [
      ldPara(hello(data.customerName), { top: 24, bold: true }),
      ldPara(headline, { top: 14, size: 20, bold: true }),
      ldPara(soon),
      ldPara('Draw Details', { top: 18, bold: true }),
      ldTicket({ label, lines: codes, size: codes.length > 1 ? 21 : 28, more, sub: data.campaignName, facts }),
      url ? ldPara(visit, { top: 20 }) + ldButton(url, 'View Draw Details') : '',
      ldPara('Wishing you good luck!', { top: 22, bold: true }),
      ldSignature,
    ].join(''),
    footer: ldEnteredFooter(data.campaignName, store),
  });

  const text = [
    hello(data.customerName), '',
    headline, '',
    plain(soon), '',
    'Draw Details', '',
    ...facts.map(([l, value]) => `• ${l}: ${value}`),
    `• ${label}: ${codes.join(', ')}${more > 0 ? ` and ${more} more` : ''}`, '',
    ...(url ? [visit, '', `View Draw Details: ${url}`, ''] : []),
    'Wishing you good luck!', '',
    ...TEXT_SIGNATURE,
  ].join('\n');

  return { subject: `The wait is almost over! ${data.campaignName} draw: ${facts[0][1]}`, html, text };
}

/** To every customer who did not win, once the results are public (resultEmailService), in the owner's wording. */
function luckyDrawNonWinnerEmail(data) {
  const store = data.storeName || '';
  const url = luckyDrawResultsUrl(data.campaignId);
  const over = `The ${boldDrawBy(data.campaignName, store)} has concluded, and the winners have been announced.`;
  const sorry = `Although your ticket wasn’t among the winning entries this time, we’d like to thank you for ${store ? `shopping with ${bold(store)} and ` : ''}being part of this rewarding experience.`;
  const view = 'You can view the complete Lucky Draw results below.';
  const more = 'We look forward to rewarding more of your shopping moments.';

  const html = ldShell({
    title: `${data.campaignName}: the winners have been announced`,
    preheader: `The winners of ${drawBy(data.campaignName, store)} have been announced.`,
    storeName: store,
    campaignName: data.campaignName,
    body: [
      ldPara(hello(data.customerName), { top: 24, bold: true }),
      ldPara(over),
      ldPara(sorry),
      url ? ldPara(view) + ldButton(url, 'View Draw Results') : '',
      ldPara(more, { top: 22 }),
      ldSignature,
    ].join(''),
    footer: `You&rsquo;re receiving this because you entered ${escapeHtml(drawBy(data.campaignName, store))}.`,
  });

  const text = [
    hello(data.customerName), '',
    plain(over), '',
    plain(sorry), '',
    ...(url ? [view, '', `View Draw Results: ${url}`, ''] : []),
    more, '',
    ...TEXT_SIGNATURE,
  ].join('\n');

  return { subject: `${data.campaignName}: the winners have been announced`, html, text };
}

/**
 * To a winner, in the owner's wording. Three ways to the prize:
 *   claimLink     this email carries the prize link (the usual one; the claim code shows there after claiming)
 *   claimOnPhone  the link went to their phone by SMS
 *   neither       no link could be made: the claim code itself
 */
function luckyDrawWinnerEmail(data) {
  const name = String(data.customerName || '').trim();
  const stores = (data.collectAt || []).filter(Boolean);
  const store = data.storeName || '';
  const ticket = data.entryCode || '';
  const expires = data.expiresAt ? luckyDrawDate(data.expiresAt) : '';
  const claimLink = data.claimLink || '';
  const headline = `🎉 Congratulations${name ? `, ${name}` : ''}! You’ve Won!`;
  const lucky = `You’re one of the lucky winners of ${boldDrawBy(data.campaignName, store)}.`;
  const facts = [ticket && ['Winning Ticket Number', ticket], expires && ['Claim Before', expires]].filter(Boolean);
  const next = claimLink
    ? 'Your reward is waiting for you. Tap below to view your winning details and claim it.'
    : data.claimOnPhone
      ? 'Your reward is waiting for you. Open the prize link we sent to your mobile number to view your winning details and claim it.'
      : `Your reward is waiting for you. Show this claim code at the store to collect it${stores.length ? `: ${stores.join(', ')}` : ''}.`;
  const code = !claimLink && !data.claimOnPhone ? data.claimCode : '';
  const thanks = 'Thank you for being part of this rewarding experience!';
  const keep = code
    ? 'Keep this code private. Anyone with it could try to claim your prize.'
    : 'Keep your prize link private. It opens on one phone only, after checking your registered mobile number.';

  const html = ldShell({
    title: 'You’ve Won!',
    preheader: `Your Reward: ${data.prizeDescription}.${expires ? ` Claim before ${expires}.` : ''}`,
    storeName: store || stores[0] || '',
    campaignName: data.campaignName,
    body: [
      ldPara(headline, { top: 26, size: 24, bold: true, center: true }),
      ldPara(lucky, { top: 10, center: true }),
      ldTicket({ label: 'Your Reward', lines: [data.prizeDescription], nowrap: false, sub: '', facts }),
      ldPara(next, { top: 20, center: true }),
      claimLink ? ldButton(claimLink, 'View &amp; Claim My Reward') : '',
      code ? `
        <tr><td align="center" style="padding:16px 20px 0;">
          <div style="display:inline-block; padding:12px 22px; border:2px dashed #ef9e1b; border-radius:12px; background:#fdf8ec; font-family:'Courier New', Courier, monospace; font-size:21px; font-weight:800; letter-spacing:2px; color:#010f44;">${escapeHtml(code)}</div>
        </td></tr>` : '',
      ldPara(thanks, { top: 22, center: true }),
      `
        <tr><td align="center" style="padding:16px 24px 24px; font-size:13px; color:#6b7280; ${LD_FONT}">Powered by <strong style="color:#010f44;">${TM_NAME}</strong></td></tr>`,
    ].join(''),
    footer: escapeHtml(keep),
  });

  const text = [
    headline, '',
    plain(lucky), '',
    `Your Reward: ${data.prizeDescription}`, '',
    ...(ticket ? [`Winning Ticket Number: ${ticket}`] : []),
    ...(expires ? [`Claim Before: ${expires}`] : []), '',
    next,
    ...(claimLink ? [`View & Claim My Reward: ${claimLink}`] : []),
    ...(code ? [`Claim code: ${code}`] : []), '',
    thanks, '',
    keep, '',
    'Powered by ScratchX™',
  ].join('\n');

  return { subject: headline, html, text };
}

// Email templates
/** To a retailer, about their Lucky Draw add-on (words: lib/luckyDraw/addonAlerts.js). */
function luckyDrawAddonAlertEmail(data) {
  const url = process.env.APP_URL ? `${process.env.APP_URL.replace(/\/$/, '')}${data.path}` : '';
  const html = ldShell({
    title: data.title,
    preheader: data.lines[0] || data.title,
    storeName: 'ScratchX',
    campaignName: 'Lucky Draw',
    body: [
      ldPara(hello(data.merchantName), { top: 24, bold: true }),
      ldPara(data.title, { size: 20, bold: true }),
      ...data.lines.map((line) => ldPara(line)),
      ldButton(url, escapeHtml(data.label)),
      ldSignature,
    ].join(''),
    footer: 'You&rsquo;re receiving this because you have a ScratchX business account.',
  });
  const text = [hello(data.merchantName), '', data.title, '', ...data.lines.flatMap((line) => [line, '']), ...(url ? [`${data.label}: ${url}`, ''] : []), ...TEXT_SIGNATURE].join('\n');
  return { subject: data.title, html, text };
}

const emailTemplates = {
  paymentConfirmation: (data) => ({
    subject: `Payment Confirmed - ScratchX Plan Activated`,
    html: `
      <h2>🎉 Welcome to ScratchX!</h2>
      <p>Hi ${data.merchantName},</p>
      <p>Your payment has been successfully processed.</p>
      <div style="background: #f0f0f0; padding: 20px; border-radius: 8px; margin: 20px 0;">
        <p><strong>Plan:</strong> ${data.planName}</p>
        <p><strong>Amount Paid:</strong> ₹${data.amount}</p>
        <p><strong>Transaction ID:</strong> ${data.transactionId}</p>
        <p><strong>Date:</strong> ${new Date(data.date).toLocaleDateString()}</p>
      </div>
      <p>Your subscription is now active and you can start creating campaigns immediately.</p>
      <p><a href="${process.env.APP_URL}/dashboard" style="background: #ef9e1b; color: white; padding: 10px 20px; border-radius: 6px; text-decoration: none; display: inline-block;">Go to Dashboard</a></p>
      <p>Best regards,<br>ScratchX Team</p>
    `,
  }),

  trialExpiring: (data) => ({
    subject: `⏰ Your Trial Expires in ${data.daysRemaining} Days`,
    html: `
      <h2>Your Free Trial is Ending Soon</h2>
      <p>Hi ${data.merchantName},</p>
      <p>Your ScratchX trial expires in <strong>${data.daysRemaining} day${data.daysRemaining !== 1 ? 's' : ''}</strong> on ${new Date(data.expiryDate).toLocaleDateString()}.</p>
      <p>Don't lose access to your campaigns! Upgrade now to continue using ScratchX.</p>
      <div style="background: #fffbf5; padding: 20px; border-radius: 8px; margin: 20px 0; border-left: 4px solid #ef9e1b;">
        <p><strong>Upgrade Options:</strong></p>
        <ul>
          <li>Single Store Plan - ₹2,099 (30% off)</li>
          <li>Multi-Store Plan - ₹2,999 (40% off)</li>
        </ul>
      </div>
      <p><a href="${process.env.APP_URL}/subscription" style="background: #ef9e1b; color: white; padding: 10px 20px; border-radius: 6px; text-decoration: none; display: inline-block;">Upgrade Now</a></p>
      <p>Best regards,<br>ScratchX Team</p>
    `,
  }),

  quotaWarning: (data) => ({
    subject: `⚠️ Quota Alert: ${data.metric} Usage at ${data.percentage}%`,
    html: `
      <h2>Quota Usage Alert</h2>
      <p>Hi ${data.merchantName},</p>
      <p>Your ${data.metric} usage has reached <strong>${data.percentage}%</strong> of your monthly limit.</p>
      <div style="background: #fff3cd; padding: 20px; border-radius: 8px; margin: 20px 0;">
        <p><strong>${data.metric}:</strong> ${data.current}/${data.limit}</p>
        <p><strong>Plan:</strong> ${data.planName}</p>
      </div>
      <p>To avoid service disruption, please consider upgrading your plan.</p>
      <p><a href="${process.env.APP_URL}/subscription" style="background: #ef9e1b; color: white; padding: 10px 20px; border-radius: 6px; text-decoration: none; display: inline-block;">View Upgrade Options</a></p>
      <p>Best regards,<br>ScratchX Team</p>
    `,
  }),

  upgradeSuccess: (data) => ({
    subject: `✅ Plan Upgraded Successfully`,
    html: `
      <h2>Plan Upgraded!</h2>
      <p>Hi ${data.merchantName},</p>
      <p>Your plan has been successfully upgraded to <strong>${data.newPlanName}</strong>.</p>
      <div style="background: #f0f0f0; padding: 20px; border-radius: 8px; margin: 20px 0;">
        <p><strong>From:</strong> ${data.oldPlanName}</p>
        <p><strong>To:</strong> ${data.newPlanName}</p>
        <p><strong>Upgrade Amount:</strong> ₹${data.proratedAmount}</p>
        <p><strong>Valid Until:</strong> ${new Date(data.expiryDate).toLocaleDateString()}</p>
      </div>
      <p>You now have access to all features of your new plan.</p>
      <p><a href="${process.env.APP_URL}/dashboard" style="background: #ef9e1b; color: white; padding: 10px 20px; border-radius: 6px; text-decoration: none; display: inline-block;">Go to Dashboard</a></p>
      <p>Best regards,<br>ScratchX Team</p>
    `,
  }),

  cancellationConfirm: (data) => ({
    subject: `📋 Subscription Cancellation Confirmed`,
    html: `
      <h2>Subscription Cancelled</h2>
      <p>Hi ${data.merchantName},</p>
      <p>Your ScratchX subscription has been successfully cancelled.</p>
      <div style="background: #f0f0f0; padding: 20px; border-radius: 8px; margin: 20px 0;">
        <p><strong>Plan:</strong> ${data.planName}</p>
        <p><strong>Cancellation Date:</strong> ${new Date(data.cancellationDate).toLocaleDateString()}</p>
        <p><strong>Data Retention:</strong> Your data will be retained for 30 days.</p>
      </div>
      <p>If you change your mind, you can reactivate your subscription within 30 days without losing your data.</p>
      <p><a href="${process.env.APP_URL}/subscription" style="background: #ef9e1b; color: white; padding: 10px 20px; border-radius: 6px; text-decoration: none; display: inline-block;">Reactivate Subscription</a></p>
      <p>We'd love to hear feedback about your experience. Please reply to this email with any suggestions.</p>
      <p>Best regards,<br>ScratchX Team</p>
    `,
  }),

  invoiceEmail: (data) => ({
    subject: `📄 Invoice ${data.invoiceNumber} from ScratchX`,
    html: `
      <h2>Invoice</h2>
      <p>Hi ${data.merchantName},</p>
      <p>Your invoice for your ScratchX subscription is ready.</p>
      <div style="background: #f0f0f0; padding: 20px; border-radius: 8px; margin: 20px 0;">
        <p><strong>Invoice Number:</strong> ${data.invoiceNumber}</p>
        <p><strong>Plan:</strong> ${data.planName}</p>
        <p><strong>Amount:</strong> ₹${data.amount}</p>
        <p><strong>Date:</strong> ${new Date(data.date).toLocaleDateString()}</p>
        <p><strong>Due Date:</strong> ${new Date(data.dueDate).toLocaleDateString()}</p>
      </div>
      <p><a href="${process.env.APP_URL}/billing/invoices/${data.invoiceNumber}/pdf" style="background: #ef9e1b; color: white; padding: 10px 20px; border-radius: 6px; text-decoration: none; display: inline-block;">Download Invoice PDF</a></p>
      <p>Best regards,<br>ScratchX Team</p>
    `,
  }),
  luckyDrawEntry: (data) => luckyDrawEntryEmail(data),
  luckyDrawReminder: (data) => luckyDrawReminderEmail(data),
  luckyDrawDateChange: (data) => ({
    subject: `New draw date for ${data.campaignName}`,
    html: `
      <h2>The draw date has changed</h2>
      <p><strong>${escapeHtml(data.campaignName)}</strong> moved its draw.</p>
      ${luckyDrawBox([
        ['Was', escapeHtml(luckyDrawDate(data.previousDate))],
        ['Now', escapeHtml(luckyDrawDate(data.newDate))],
      ])}
      ${luckyDrawNotice}
    `,
  }),
  luckyDrawEntriesExtended: (data) => ({
    subject: `More time to enter ${data.campaignName}`,
    html: `
      <h2>Entries are open for longer</h2>
      <p>You can now enter <strong>${escapeHtml(data.campaignName)}</strong> for longer.</p>
      ${luckyDrawBox([
        ['Entries close', escapeHtml(luckyDrawDate(data.newCloseDate))],
        ['Winners revealed', escapeHtml(luckyDrawDate(data.revealDate))],
      ])}
      ${luckyDrawNotice}
    `,
  }),
  luckyDrawWinner: (data) => luckyDrawWinnerEmail(data),
  luckyDrawNonWinner: (data) => luckyDrawNonWinnerEmail(data),
  luckyDrawAddonAlert: (data) => luckyDrawAddonAlertEmail(data),
};

/** A template's { subject, html, text? } without sending it (previews and tests). */
export function renderEmail(templateName, data) {
  const template = emailTemplates[templateName];
  if (!template) throw new Error(`Email template "${templateName}" not found`);
  return template(data);
}

/**
 * Send email
 */
export async function sendEmail(recipient, templateName, data) {
  try {
    const template = emailTemplates[templateName];
    if (!template) {
      throw new Error(`Email template "${templateName}" not found`);
    }

    const emailContent = template(data);

    // Send email
    const info = await transporter.sendMail({
      from: EMAIL_FROM_ADDRESS,
      to: recipient,
      subject: emailContent.subject,
      html: emailContent.html,
      ...(emailContent.text ? { text: emailContent.text } : {}),
    });

    // Log email
    await EmailLog.create({
      recipient,
      templateName,
      subject: emailContent.subject,
      status: 'sent',
      messageId: info.messageId,
      metadata: data,
    });

    return { success: true, messageId: info.messageId };
  } catch (error) {
    console.error(`Error sending email (${templateName}):`, error);

    // Log failed email
    try {
      await EmailLog.create({
        recipient,
        templateName,
        status: 'failed',
        error: error.message,
        metadata: data,
      });
    } catch (logError) {
      console.error('Error logging failed email:', logError);
    }

    throw error;
  }
}

/**
 * Send bulk emails
 */
export async function sendBulkEmails(recipients, templateName, data) {
  const results = [];

  for (const recipient of recipients) {
    try {
      const result = await sendEmail(recipient, templateName, data);
      results.push({ recipient, success: true, ...result });
    } catch (error) {
      results.push({ recipient, success: false, error: error.message });
    }
  }

  return results;
}

/**
 * Scratch-Specific Email Methods
 */

/**
 * Send plan purchase/activation email
 */
export async function sendPlanPurchaseEmail(userEmail, merchantName, planName, unlimitedDays = 365) {
  const expiryDate = new Date(Date.now() + unlimitedDays * 24 * 60 * 60 * 1000).toLocaleDateString();
  return sendEmail(userEmail, 'paymentConfirmation', {
    merchantName,
    planName,
    amount: '0',
    transactionId: 'PLAN_ACTIVATION',
    date: new Date(),
  });
}

/**
 * Send scratch pack purchase email
 */
export async function sendScratchPackPurchaseEmail(userEmail, merchantName, quantity, price) {
  const html = `
    <h2>✅ Scratch Pack Purchase Confirmed</h2>
    <p>Hi ${merchantName},</p>
    <p>Thank you for purchasing a scratch pack from ScratchX!</p>
    <div style="background: #f0f0f0; padding: 20px; border-radius: 8px; margin: 20px 0;">
      <p><strong>Scratches Purchased:</strong> ${quantity.toLocaleString()}</p>
      <p><strong>Amount Paid:</strong> ₹${price}</p>
      <p><strong>Validity:</strong> 1 Year</p>
    </div>
    <p>Your scratches have been added to your account and you can start using them immediately to create campaigns.</p>
    <p><a href="${process.env.APP_URL}/dashboard" style="background: #ef9e1b; color: white; padding: 10px 20px; border-radius: 6px; text-decoration: none; display: inline-block;">Go to Dashboard</a></p>
    <p>Best regards,<br>ScratchX Team</p>
  `;

  try {
    await transporter.sendMail({
      from: EMAIL_FROM_ADDRESS,
      to: userEmail,
      subject: `✅ Scratch Pack Purchase Confirmed - ${quantity.toLocaleString()} Scratches`,
      html,
    });

    await EmailLog.create({
      recipient: userEmail,
      templateName: 'scratchPurchaseConfirmation',
      subject: `✅ Scratch Pack Purchase Confirmed - ${quantity.toLocaleString()} Scratches`,
      status: 'sent',
      metadata: { quantity, price },
    });

    return { success: true };
  } catch (error) {
    console.error('Error sending scratch pack purchase email:', error);
    await EmailLog.create({
      recipient: userEmail,
      templateName: 'scratchPurchaseConfirmation',
      status: 'failed',
      error: error.message,
      metadata: { quantity, price },
    });
    throw error;
  }
}

/**
 * Send expiry warning email (15, 7, 3, or 1 day warning)
 */
export async function sendExpiryWarningEmail(userEmail, merchantName, daysRemaining) {
  let severity = 'low';
  let color = '#3b82f6'; // blue for 15 days
  let message = `Your unlimited scratches will expire in ${daysRemaining} days.`;

  if (daysRemaining <= 1) {
    severity = 'critical';
    color = '#ef4444'; // red for 1 day
    message = `⚠️ URGENT: Your unlimited scratches expire TOMORROW!`;
  } else if (daysRemaining <= 3) {
    severity = 'high';
    color = '#f97316'; // orange for 3 days
    message = `⚠️ Your unlimited scratches will expire in ${daysRemaining} days.`;
  } else if (daysRemaining <= 7) {
    severity = 'medium';
    color = '#eab308'; // yellow for 7 days
    message = `Your unlimited scratches will expire in ${daysRemaining} days. Plan ahead!`;
  }

  const html = `
    <h2 style="color: ${color};">Scratch Entitlement Expiring Soon</h2>
    <p>Hi ${escapeHtml(merchantName)},</p>
    <p style="font-size: 16px; color: ${color}; font-weight: bold;">${message}</p>
    <div style="background: ${color}20; padding: 20px; border-radius: 8px; margin: 20px 0; border-left: 4px solid ${color};">
      <p><strong>Days Remaining:</strong> ${daysRemaining}</p>
      <p><strong>What happens then:</strong> you can't create campaigns or add scratch cards until you renew. Your plan, stores and customer data stay.</p>
    </div>
    <p>You can renew as soon as your days end, for another 365 days of unlimited scratch cards. The Renew button and the price will be on your Subscription page.</p>
    <p><a href="${process.env.APP_URL}${RENEW_PATH}" style="background: ${color}; color: white; padding: 10px 20px; border-radius: 6px; text-decoration: none; display: inline-block;">View Subscription</a></p>
    <p>Best regards,<br>ScratchX Team</p>
  `;

  try {
    await transporter.sendMail({
      from: EMAIL_FROM_ADDRESS,
      to: userEmail,
      subject: `⏰ Scratch Entitlement Expires in ${daysRemaining} Day${daysRemaining !== 1 ? 's' : ''}`,
      html,
    });

    await EmailLog.create({
      recipient: userEmail,
      templateName: 'expiryWarning',
      subject: `⏰ Scratch Entitlement Expires in ${daysRemaining} Day${daysRemaining !== 1 ? 's' : ''}`,
      status: 'sent',
      severity,
      metadata: { daysRemaining },
    });

    return { success: true };
  } catch (error) {
    console.error('Error sending expiry warning email:', error);
    await EmailLog.create({
      recipient: userEmail,
      templateName: 'expiryWarning',
      status: 'failed',
      error: error.message,
      metadata: { daysRemaining },
    });
    throw error;
  }
}

/**
 * Send entitlement expired email (no more scratches available)
 */
export async function sendEntitlementExpiredEmail(userEmail, merchantName) {
  const html = `
    <h2 style="color: #ef4444;">🚨 Scratch Entitlement Expired</h2>
    <p>Hi ${escapeHtml(merchantName)},</p>
    <p style="font-size: 16px; color: #ef4444; font-weight: bold;">Your 365 days of unlimited scratch cards have ended.</p>
    <div style="background: #fef2f2; padding: 20px; border-radius: 8px; margin: 20px 0; border-left: 4px solid #ef4444;">
      <p><strong>What This Means:</strong></p>
      <ul>
        <li>You cannot create new campaigns</li>
        <li>You cannot activate or allocate scratches to existing campaigns</li>
        <li>Active campaigns cannot receive new scratch assignments</li>
      </ul>
      <p><strong>How to continue:</strong> renew your plan for another 365 days of unlimited scratch cards. The price is on your Subscription page, and your days start as soon as the payment is confirmed.</p>
    </div>
    <p>Your plan, stores and customer data are safe.</p>
    <p><a href="${process.env.APP_URL}${RENEW_PATH}" style="background: #ef4444; color: white; padding: 12px 24px; border-radius: 6px; text-decoration: none; display: inline-block; font-weight: bold; font-size: 16px;">${RENEW_LABEL}</a></p>
    <p>Questions? Reply to this email or contact our support team at support@thescratchx.com</p>
    <p>Best regards,<br>ScratchX Team</p>
  `;

  try {
    await transporter.sendMail({
      from: EMAIL_FROM_ADDRESS,
      to: userEmail,
      subject: `🚨 Action Required: Your Scratches Have Expired`,
      html,
    });

    await EmailLog.create({
      recipient: userEmail,
      templateName: 'entitlementExpired',
      subject: `🚨 Action Required: Your Scratches Have Expired`,
      status: 'sent',
      severity: 'critical',
      metadata: { expiryTime: new Date() },
    });

    return { success: true };
  } catch (error) {
    console.error('Error sending entitlement expired email:', error);
    await EmailLog.create({
      recipient: userEmail,
      templateName: 'entitlementExpired',
      status: 'failed',
      error: error.message,
      metadata: { expiryTime: new Date() },
    });
    throw error;
  }
}

/**
 * Send distributor plan/license order confirmation email (to the purchaser)
 */
export async function sendDistributorOrderConfirmationEmail(distributor, order) {
  const itemsHtml = order.items
    .map(
      (item) => `
      <tr>
        <td style="padding:8px;border-bottom:1px solid #e5e7eb;">${item.planName || item.planType}</td>
        <td style="padding:8px;border-bottom:1px solid #e5e7eb;text-align:center;">${item.quantity}</td>
        <td style="padding:8px;border-bottom:1px solid #e5e7eb;text-align:right;">₹${item.unitCostPrice.toLocaleString()}</td>
        <td style="padding:8px;border-bottom:1px solid #e5e7eb;text-align:right;">₹${item.lineTotal.toLocaleString()}</td>
      </tr>`
    )
    .join('');

  const html = `
    <h2>✅ Order Confirmed</h2>
    <p>Hi ${distributor.name || distributor.email},</p>
    <p>Your ScratchX plan license order has been confirmed and credited to your inventory.</p>
    <table style="width:100%;border-collapse:collapse;margin:20px 0;">
      <thead>
        <tr style="background:#f9fafb;">
          <th style="padding:8px;text-align:left;">License</th>
          <th style="padding:8px;text-align:center;">Qty</th>
          <th style="padding:8px;text-align:right;">Unit Price</th>
          <th style="padding:8px;text-align:right;">Amount</th>
        </tr>
      </thead>
      <tbody>${itemsHtml}</tbody>
    </table>
    <div style="background: #f0f0f0; padding: 20px; border-radius: 8px; margin: 20px 0;">
      <p><strong>Order Number:</strong> ${order.orderNumber}</p>
      <p><strong>Subtotal:</strong> ₹${order.pricing.subtotal.toLocaleString()}</p>
      <p><strong>GST (18%):</strong> ₹${order.pricing.gst.toLocaleString()}</p>
      <p><strong>Total Paid:</strong> ₹${order.pricing.grandTotal.toLocaleString()}</p>
    </div>
    <p><a href="${process.env.APP_URL}/distributor-overview" style="background: #ef9e1b; color: white; padding: 10px 20px; border-radius: 6px; text-decoration: none; display: inline-block;">Go to Dashboard</a></p>
    <p>Best regards,<br>ScratchX Team</p>
  `;

  const subject = `✅ Order Confirmed - #${order.orderNumber}`;

  try {
    await transporter.sendMail({ from: EMAIL_FROM_ADDRESS, to: distributor.email, subject, html });
    await EmailLog.create({
      recipient: distributor.email,
      templateName: 'distributorOrderConfirmation',
      subject,
      status: 'sent',
      metadata: { orderNumber: order.orderNumber, grandTotal: order.pricing.grandTotal },
    });
    return { success: true };
  } catch (error) {
    console.error('Error sending distributor order confirmation email:', error);
    await EmailLog.create({
      recipient: distributor.email,
      templateName: 'distributorOrderConfirmation',
      status: 'failed',
      error: error.message,
      metadata: { orderNumber: order.orderNumber },
    }).catch(() => {});
    throw error;
  }
}

/**
 * Send a purchase alert email to platform admins (Super_Admin accounts).
 *
 * @param {string[]} adminEmails
 * @param {{ name?: string, email: string, phone?: string, role?: string }} purchaser
 * @param {{ orderNumber: string, purchaseType: string, itemsSummary: string, amount: number }} purchase
 */
export async function sendAdminPurchaseAlertEmail(adminEmails, purchaser, purchase) {
  if (!adminEmails || adminEmails.length === 0) {
    return { success: false, reason: 'no_admin_recipients' };
  }

  const html = `
    <h2>💰 New Purchase on ScratchX</h2>
    <p>${purchaser.name || purchaser.email} (${purchaser.role || 'account'}) just completed a purchase.</p>
    <div style="background: #f0f0f0; padding: 20px; border-radius: 8px; margin: 20px 0;">
      <p><strong>Purchased By:</strong> ${purchaser.name || '—'}</p>
      <p><strong>Email:</strong> ${purchaser.email}</p>
      <p><strong>Phone:</strong> ${purchaser.phone || '—'}</p>
      <p><strong>Role:</strong> ${purchaser.role || '—'}</p>
    </div>
    <div style="background: #fffbf5; padding: 20px; border-radius: 8px; margin: 20px 0; border-left: 4px solid #ef9e1b;">
      <p><strong>Purchase Type:</strong> ${purchase.purchaseType}</p>
      <p><strong>Order Number:</strong> ${purchase.orderNumber}</p>
      <p><strong>Items:</strong> ${purchase.itemsSummary}</p>
      <p><strong>Amount Paid:</strong> ₹${purchase.amount.toLocaleString()}</p>
    </div>
    <p>Best regards,<br>ScratchX System</p>
  `;

  const subject = `💰 ${purchase.purchaseType} - ₹${purchase.amount.toLocaleString()} by ${purchaser.name || purchaser.email}`;

  const results = [];
  for (const email of adminEmails) {
    try {
      await transporter.sendMail({ from: EMAIL_FROM_ADDRESS, to: email, subject, html });
      await EmailLog.create({
        recipient: email,
        templateName: 'adminPurchaseAlert',
        subject,
        status: 'sent',
        metadata: { orderNumber: purchase.orderNumber, purchaserEmail: purchaser.email },
      });
      results.push({ email, success: true });
    } catch (error) {
      console.error('Error sending admin purchase alert email:', error);
      await EmailLog.create({
        recipient: email,
        templateName: 'adminPurchaseAlert',
        status: 'failed',
        error: error.message,
        metadata: { orderNumber: purchase.orderNumber },
      }).catch(() => {});
      results.push({ email, success: false });
    }
  }
  return results;
}

/**
 * Send a new store team member (Store_Manager/Store_Staff) their account
 * invite. Deliberately does NOT include the plaintext password in the
 * email body — emailing credentials in plaintext is unencrypted in transit,
 * persists indefinitely in inboxes, and has no expiry. The business owner
 * sets the password directly when creating the account and shares it with
 * the team member separately.
 */
export async function sendTeamMemberInviteEmail(memberEmail, memberName, role, storeName) {
  const roleLabel = role === 'Store_Manager' ? 'Store Manager' : 'Store Staff';
  const html = `
    <h2>🎉 Welcome to ScratchX!</h2>
    <p>Hi ${memberName},</p>
    <p>Your business owner has created a ScratchX account for you as <strong>${roleLabel}</strong> at <strong>${storeName}</strong>.</p>
    <div style="background: #f0f0f0; padding: 20px; border-radius: 8px; margin: 20px 0;">
      <p><strong>Login Email:</strong> ${memberEmail}</p>
      <p><strong>Role:</strong> ${roleLabel}</p>
      <p><strong>Store:</strong> ${storeName}</p>
    </div>
    <p>Your password was set by your business owner — contact them directly if you need it. For security, we don't include passwords in email.</p>
    <p><a href="${process.env.APP_URL}/auth/login" style="background: #ef9e1b; color: white; padding: 10px 20px; border-radius: 6px; text-decoration: none; display: inline-block;">Log In to ScratchX</a></p>
    <p>Best regards,<br>ScratchX Team</p>
  `;

  const subject = `🎉 You've been added to ${storeName} on ScratchX`;

  try {
    await transporter.sendMail({ from: EMAIL_FROM_ADDRESS, to: memberEmail, subject, html });
    await EmailLog.create({
      recipient: memberEmail,
      templateName: 'teamMemberInvite',
      subject,
      status: 'sent',
      metadata: { role, storeName },
    });
    return { success: true };
  } catch (error) {
    console.error('Error sending team member invite email:', error);
    await EmailLog.create({
      recipient: memberEmail,
      templateName: 'teamMemberInvite',
      status: 'failed',
      error: error.message,
      metadata: { role, storeName },
    }).catch(() => {});
    throw error;
  }
}

/**
 * Test email service
 */
export async function testEmailService() {
  try {
    await transporter.verify();
    console.log('✅ Email service is configured correctly');
    return true;
  } catch (error) {
    console.error('❌ Email service error:', error);
    return false;
  }
}

export default {
  sendEmail,
  sendBulkEmails,
  sendPlanPurchaseEmail,
  sendScratchPackPurchaseEmail,
  sendExpiryWarningEmail,
  sendEntitlementExpiredEmail,
  sendDistributorOrderConfirmationEmail,
  sendAdminPurchaseAlertEmail,
  sendTeamMemberInviteEmail,
  testEmailService,
};
