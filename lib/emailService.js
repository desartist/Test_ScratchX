/**
 * Email Service
 *
 * Handles all email communications for ScratchX
 * Supports multiple email events (payment, trial, quota, etc)
 */

import nodemailer from 'nodemailer';
import EmailLog from '@/models/emailLogModel';

// Configure email transporter (real SMTP — see SMTP_* vars in .env.local)
const transporter = nodemailer.createTransport({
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
const LUCKY_DRAW_LEVELS = { 1: 'Grand Prize', 2: 'Second Prize', 3: 'Third Prize' };
const luckyDrawLevel = (rank) => {
  const n = Number(rank);
  if (LUCKY_DRAW_LEVELS[n]) return LUCKY_DRAW_LEVELS[n];
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th';
  return `${n}${suffix} Prize`;
};
const luckyDrawNotice = '<p style="color: #637080; font-size: 13px;">The store may change the draw date. You will always see the latest date on the draw page.</p>';
const luckyDrawBox = (rows) =>
  `<div style="background: #f6f7fc; padding: 16px 20px; border-radius: 12px; margin: 20px 0;">${rows.map(([label, value]) => `<p style="margin: 6px 0;"><strong>${label}:</strong> ${value}</p>`).join('')}</div>`;

// ── Lucky Draw customer emails (entry confirmation, winner) ────────────────────────────────────
// Styled as the scratch-card screens the customer sees: a store header, a big celebration line, a
// gold card with the code, a details table. Tables and inline styles only (Gmail, Outlook, Apple
// Mail); every gradient has a solid bgcolor fallback. Every value is escaped.
const LD_FONT = "font-family: 'Afacad', 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;";
const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || '';
const luckyDrawResultsUrl = (campaignId) =>
  process.env.APP_URL && campaignId ? `${process.env.APP_URL.replace(/\/$/, '')}/lucky-draw/${encodeURIComponent(String(campaignId))}/reveal` : '';
// Prize card colours by level: gold, silver, bronze, then the brand gold.
const LD_TIERS = {
  1: { emoji: '🏆', solid: '#ffa000', gradient: 'linear-gradient(150deg,#ffc107 0%,#ff9800 100%)', band: '#e98c00', ink: '#ffffff', soft: '#fff3dc' },
  2: { emoji: '🥈', solid: '#8d99ae', gradient: 'linear-gradient(150deg,#b8c2d3 0%,#7f8ba3 100%)', band: '#75819a', ink: '#ffffff', soft: '#eef1f7' },
  3: { emoji: '🥉', solid: '#c77a45', gradient: 'linear-gradient(150deg,#e2a06d 0%,#b8693a 100%)', band: '#a75e33', ink: '#ffffff', soft: '#fbe9dc' },
};
const ldTier = (rank) => LD_TIERS[Number(rank)] || { ...LD_TIERS[1], emoji: '🎁' };

function ldDetails(rows) {
  if (!rows.length) return '';
  return `<tr><td style="padding:16px 20px 0;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f8f8f8" style="background:#f8f8f8; border-radius:14px;">
      ${rows.map(([label, value], i) => `<tr>
        <td style="padding:${i === 0 ? '14px' : '8px'} 18px ${i === rows.length - 1 ? '14px' : '0'}; font-size:12px; font-weight:600; letter-spacing:0.5px; text-transform:uppercase; color:#aaaaaa; white-space:nowrap; ${LD_FONT}">${escapeHtml(label)}</td>
        <td align="right" style="padding:${i === 0 ? '14px' : '8px'} 18px ${i === rows.length - 1 ? '14px' : '0'}; font-size:14px; font-weight:600; color:#333333; ${LD_FONT}">${escapeHtml(value)}</td>
      </tr>`).join('')}
    </table>
  </td></tr>`;
}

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
              <div style="font-size:12px; color:#999999;">${escapeHtml(campaignName)}</div>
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

/** The Lucky Draw entry confirmation: "You're In!", the gold Entry ID card, details, not-a-win note. */
function luckyDrawEntryEmail(data) {
  const code = data.entryCode || (data.entryNumber ? `#${data.entryNumber}` : '');
  const store = data.storeName || '';
  const greeting = data.customerName ? `Hi ${escapeHtml(firstName(data.customerName))}, your` : 'Your';
  const resultsUrl = luckyDrawResultsUrl(data.campaignId);
  const rows = [
    data.customerName && ['Name', data.customerName],
    store && ['Store', store],
    data.storeCity && ['Location', data.storeCity],
    Number(data.billAmount) > 0 && ['Bill amount', `₹${Number(data.billAmount).toLocaleString('en-IN')}`],
    data.registeredAt && ['Registered', luckyDrawDate(data.registeredAt)],
    data.drawDate && ['Draw date', luckyDrawDate(data.drawDate)],
  ].filter(Boolean);

  const body = `
        <tr><td align="center" style="padding:28px 20px 12px; ${LD_FONT}">
          <div style="font-size:46px; line-height:1;">🎉</div>
          <div style="margin-top:10px; font-size:32px; font-weight:900; color:#ef7f0e;">You&rsquo;re In!</div>
          <div style="margin-top:6px; font-size:14px; color:#7a7a7a;">${greeting} entry is confirmed.</div>
        </td></tr>
        <tr><td style="padding:8px 20px 0;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffa000" style="border-radius:20px; background:#ffa000; background-image:linear-gradient(150deg,#ffc107 0%,#ff9800 100%);">
            <tr><td align="center" style="padding:26px 20px 20px; ${LD_FONT}">
              <div style="display:inline-block; width:64px; height:64px; line-height:64px; border-radius:32px; background:rgba(0,0,0,0.12); font-size:30px;">🎁</div>
              <div style="margin-top:12px; font-size:28px; font-weight:900; color:#ffffff;">Lucky Draw Entry</div>
              <div style="margin-top:6px; font-size:16px; font-weight:700; color:#fff7e6;">${escapeHtml(data.campaignName)}</div>
              ${data.drawDate ? `<div style="margin-top:6px; font-size:13px; color:#fff3dc;">Winners announced on ${escapeHtml(luckyDrawDate(data.drawDate))}</div>` : ''}
            </td></tr>
            <tr><td align="center" bgcolor="#e98c00" style="padding:16px 20px 20px; background:rgba(0,0,0,0.13); border-radius:0 0 20px 20px; ${LD_FONT}">
              <div style="font-size:11px; font-weight:700; letter-spacing:1.2px; text-transform:uppercase; color:#fff3dc;">Your Lucky Draw Entry ID</div>
              <div style="display:inline-block; margin-top:10px; padding:10px 18px; border:1px dashed rgba(255,255,255,0.6); border-radius:8px; background:rgba(255,255,255,0.14); font-family:'Courier New', Courier, monospace; font-size:20px; font-weight:800; letter-spacing:2px; color:#ffffff;">${escapeHtml(code)}</div>
            </td></tr>
          </table>
        </td></tr>
        ${ldDetails(rows)}
        <tr><td style="padding:16px 20px 0;">
          <div style="padding:11px 14px; border-radius:12px; background:#eef0ff; color:#010f44; font-size:13px; font-weight:700; text-align:center; ${LD_FONT}">Registering does not mean you have won a prize.</div>
        </td></tr>
        <tr><td style="padding:14px 24px 0; font-size:13px; line-height:1.6; color:#7a7a7a; text-align:center; ${LD_FONT}">
          Keep this Entry ID for reference. If you win, we&rsquo;ll contact you by SMS and email with a claim code to collect your prize at the store.
        </td></tr>
        ${ldButton(resultsUrl, 'View the draw &amp; results')}
        <tr><td style="padding:18px 24px 22px; font-size:12px; line-height:1.5; color:#9aa1b5; text-align:center; ${LD_FONT}">
          The store may change the draw date. You will always see the latest date on the draw page.
        </td></tr>`;

  const html = ldShell({
    title: `You're in the ${data.campaignName} lucky draw`,
    preheader: `Your Entry ID is ${code}. Keep it for reference.`,
    storeName: store,
    campaignName: data.campaignName,
    body,
    footer: `You&rsquo;re receiving this because you entered ${escapeHtml(data.campaignName)}${store ? ` at ${escapeHtml(store)}` : ''}. Sent by ScratchX.`,
  });

  const text = [
    "You're in!",
    `${data.customerName ? `Hi ${firstName(data.customerName)}, your` : 'Your'} entry for ${data.campaignName} is confirmed.`,
    '',
    `Your Lucky Draw Entry ID: ${code}`,
    ...rows.map(([label, value]) => `${label}: ${value}`),
    '',
    'Registering does not mean you have won a prize. If you win, we will contact you by SMS and email with a claim code to collect your prize at the store.',
    ...(resultsUrl ? ['', `View the draw and results: ${resultsUrl}`] : []),
    '',
    'The store may change the draw date. You will always see the latest date on the draw page.',
  ].join('\n');

  return { subject: `You're in the ${data.campaignName} lucky draw · Entry ID ${code}`, html, text };
}

/**
 * The Lucky Draw winner email: "Congratulations!", the prize on a card in its level's colour, the
 * claim code with the collect-by date, how to collect, where, and to keep the code private.
 */
function luckyDrawWinnerEmail(data) {
  const level = luckyDrawLevel(data.rank);
  const tier = ldTier(data.rank);
  const name = firstName(data.customerName);
  const resultsUrl = luckyDrawResultsUrl(data.campaignId);
  const expires = data.expiresAt ? luckyDrawDate(data.expiresAt) : '';
  const value = Number(data.prizeValue) > 0 ? `₹${Number(data.prizeValue).toLocaleString('en-IN')}` : '';
  const collectAt = (data.collectAt || []).filter(Boolean);
  const rows = [
    data.customerName && ['Winner', data.customerName],
    data.entryCode && ['Entry ID', data.entryCode],
    data.storeName && ['Entered at', data.storeName],
  ].filter(Boolean);
  const steps = [
    ['Visit a participating store', expires ? `Any time before ${expires}.` : 'Before your claim code expires.'],
    ['Show your claim code', 'Show this email or tell the staff the code.'],
    ['Collect your prize', 'Staff check your name and mobile number, then hand it over.'],
  ];

  const body = `
        <tr><td align="center" style="padding:28px 20px 12px; ${LD_FONT}">
          <div style="font-size:50px; line-height:1;">🎉</div>
          <div style="margin-top:10px; font-size:32px; font-weight:900; color:#ef7f0e;">Congratulations${name ? `, ${escapeHtml(name)}` : ''}!</div>
          <div style="margin-top:6px; font-size:15px; color:#555555;">You won the <strong style="color:#010f44;">${escapeHtml(level)}</strong> in <strong style="color:#010f44;">${escapeHtml(data.campaignName)}</strong>.</div>
        </td></tr>
        <tr><td style="padding:8px 20px 0;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${tier.solid}" style="border-radius:20px; background:${tier.solid}; background-image:${tier.gradient};">
            <tr><td align="center" style="padding:26px 20px 20px; ${LD_FONT}">
              <div style="display:inline-block; width:72px; height:72px; line-height:72px; border-radius:36px; background:rgba(0,0,0,0.12); font-size:36px;">${tier.emoji}</div>
              <div style="margin-top:12px;"><span style="display:inline-block; padding:4px 12px; border-radius:999px; background:rgba(255,255,255,0.22); color:${tier.ink}; font-size:12px; font-weight:800; letter-spacing:0.6px; text-transform:uppercase;">${escapeHtml(level)}</span></div>
              <div style="margin-top:10px; font-size:28px; font-weight:900; line-height:1.15; color:${tier.ink};">${escapeHtml(data.prizeDescription)}</div>
              ${value ? `<div style="margin-top:6px; font-size:16px; font-weight:700; color:${tier.soft};">Worth ${escapeHtml(value)}</div>` : ''}
            </td></tr>
            <tr><td align="center" bgcolor="${tier.band}" style="padding:16px 20px 20px; background:rgba(0,0,0,0.14); border-radius:0 0 20px 20px; ${LD_FONT}">
              <div style="font-size:11px; font-weight:700; letter-spacing:1.2px; text-transform:uppercase; color:${tier.soft};">Your claim code</div>
              <div style="display:inline-block; margin-top:10px; padding:12px 22px; border:1px dashed rgba(255,255,255,0.65); border-radius:10px; background:rgba(255,255,255,0.16); font-family:'Courier New', Courier, monospace; font-size:21px; font-weight:800; letter-spacing:2px; color:#ffffff;">${escapeHtml(data.claimCode)}</div>
              ${expires ? `<div style="margin-top:10px; font-size:13px; font-weight:700; color:#ffffff;">Collect before ${escapeHtml(expires)}</div>` : ''}
            </td></tr>
          </table>
        </td></tr>

        <tr><td style="padding:20px 20px 0; ${LD_FONT}">
          <div style="font-size:16px; font-weight:800; color:#010f44; margin-bottom:10px;">How to collect your prize</div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
            ${steps.map(([title, text], i) => `<tr>
              <td width="34" valign="top" style="padding:${i ? '10px' : '0'} 0 0;">
                <div style="width:26px; height:26px; line-height:26px; border-radius:13px; background:#010f44; color:#ffffff; font-size:12px; font-weight:800; text-align:center; ${LD_FONT}">${i + 1}</div>
              </td>
              <td valign="top" style="padding:${i ? '10px' : '0'} 0 0 4px; ${LD_FONT}">
                <div style="font-size:14px; font-weight:700; color:#010f44;">${title}</div>
                <div style="font-size:13px; color:#7a7a7a; line-height:1.5;">${escapeHtml(text)}</div>
              </td>
            </tr>`).join('')}
          </table>
        </td></tr>

        ${collectAt.length ? `<tr><td style="padding:18px 20px 0; ${LD_FONT}">
          <div style="font-size:12px; font-weight:700; letter-spacing:0.5px; text-transform:uppercase; color:#aaaaaa; margin-bottom:8px;">Collect at</div>
          <div>${collectAt.map((store) => `<span style="display:inline-block; margin:0 6px 6px 0; padding:6px 12px; border-radius:999px; background:#fff4e3; color:#8a5300; font-size:13px; font-weight:700;">📍 ${escapeHtml(store)}</span>`).join('')}</div>
        </td></tr>` : ''}

        ${ldDetails(rows)}

        <tr><td style="padding:16px 20px 0;">
          <div style="padding:11px 14px; border-radius:12px; background:#fff4e3; color:#6b4510; font-size:13px; line-height:1.5; text-align:center; ${LD_FONT}"><strong>Keep this code private.</strong> Anyone with it could try to claim your prize. Staff may ask for your registered mobile number.</div>
        </td></tr>
        ${ldButton(resultsUrl, 'See all the winners')}
        <tr><td style="padding:18px 24px 22px; font-size:12px; line-height:1.5; color:#9aa1b5; text-align:center; ${LD_FONT}">
          The prize is provided by the store. If the code expires before you collect, ask the store.
        </td></tr>`;

  const html = ldShell({
    title: `You won the ${level} in ${data.campaignName}`,
    preheader: `Your claim code is ${data.claimCode}${expires ? `. Collect before ${expires}` : ''}.`,
    storeName: data.storeName || collectAt[0] || '',
    campaignName: data.campaignName,
    body,
    footer: `You&rsquo;re receiving this because you won a prize in ${escapeHtml(data.campaignName)}. Sent by ScratchX.`,
  });

  const text = [
    `Congratulations${name ? `, ${name}` : ''}!`,
    `You won the ${level} in ${data.campaignName}: ${data.prizeDescription}${value ? ` (worth ${value})` : ''}.`,
    '',
    `Your claim code: ${data.claimCode}`,
    ...(expires ? [`Collect before: ${expires}`] : []),
    ...(collectAt.length ? [`Collect at: ${collectAt.join(', ')}`] : []),
    ...rows.map(([label, v]) => `${label}: ${v}`),
    '',
    'How to collect: visit a participating store, show your claim code, and the staff check your name and mobile number before handing over your prize.',
    'Keep this code private. Anyone with it could try to claim your prize.',
    ...(resultsUrl ? ['', `See all the winners: ${resultsUrl}`] : []),
  ].join('\n');

  return { subject: `🎉 You won the ${level} in ${data.campaignName}`, html, text };
}

// Email templates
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
      <p><a href="${process.env.APP_URL}/billing/upgrade" style="background: #ef9e1b; color: white; padding: 10px 20px; border-radius: 6px; text-decoration: none; display: inline-block;">Upgrade Now</a></p>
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
      <p><a href="${process.env.APP_URL}/billing/upgrade" style="background: #ef9e1b; color: white; padding: 10px 20px; border-radius: 6px; text-decoration: none; display: inline-block;">View Upgrade Options</a></p>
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
      <p><a href="${process.env.APP_URL}/billing/upgrade" style="background: #ef9e1b; color: white; padding: 10px 20px; border-radius: 6px; text-decoration: none; display: inline-block;">Reactivate Subscription</a></p>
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
  luckyDrawOtp: (data) => ({
    subject: `${data.code} is your ${data.campaignName} verification code`,
    html: `
      <h2>Your verification code</h2>
      <p>Use this code to complete your entry in <strong>${escapeHtml(data.campaignName)}</strong>.</p>
      <p style="font-family: monospace; font-size: 30px; font-weight: 700; letter-spacing: 6px; margin: 18px 0;">${escapeHtml(data.code)}</p>
      <p>It expires in ${escapeHtml(data.minutes)} minutes. Do not share it with anyone. If you did not ask for it, you can ignore this email.</p>
    `,
  }),
  luckyDrawWinner: (data) => luckyDrawWinnerEmail(data),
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
    <p>Hi ${merchantName},</p>
    <p style="font-size: 16px; color: ${color}; font-weight: bold;">${message}</p>
    <div style="background: ${color}20; padding: 20px; border-radius: 8px; margin: 20px 0; border-left: 4px solid ${color};">
      <p><strong>Days Remaining:</strong> ${daysRemaining}</p>
      <p><strong>Action Required:</strong> After expiry, you'll need to purchase scratch packs to continue creating campaigns.</p>
    </div>
    <p>We recommend purchasing a scratch pack now to avoid service disruption. Browse our available packs below:</p>
    <ul>
      <li>1K Scratches - ₹49.99</li>
      <li>5K Scratches - ₹224.99 (10% OFF)</li>
      <li>10K Scratches - ₹399.99 (20% OFF) - Best Value</li>
      <li>50K Scratches - ₹1799.99 (25% OFF)</li>
    </ul>
    <p><a href="${process.env.APP_URL}/billing/scratch-packs" style="background: ${color}; color: white; padding: 10px 20px; border-radius: 6px; text-decoration: none; display: inline-block;">Purchase Scratch Pack</a></p>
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
 * Plan renewal reminder to a retailer (lib/services/network/renewalService.js): their plan
 * ends in `daysLeft` days; renewing keeps their campaigns and unlimited scratches running.
 * Never throws: the caller carries on whether or not the email went.
 */
export async function sendRenewalReminderEmail(userEmail, { merchantName, planType, validUntil, daysLeft }) {
  const when = new Date(validUntil).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });
  const subject = `Your ScratchX ${planType || ''} plan ends in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`.replace(/\s+/g, ' ');
  const html = `
    <h2 style="color:#0f172a;">Time to renew your ScratchX plan</h2>
    <p>Hi ${escapeHtml(merchantName || 'there')},</p>
    <p>Your <strong>${escapeHtml(planType || 'ScratchX')}</strong> plan ends on <strong>${escapeHtml(when)}</strong> (${daysLeft} day${daysLeft === 1 ? '' : 's'} from now).</p>
    <p>Renew before then to keep your campaigns and unlimited scratches running without a break.</p>
    <p><a href="${process.env.APP_URL}/billing/plans" style="background:#f59e0b;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;display:inline-block;">Renew my plan</a></p>
    <p>Questions? Reply to this email or talk to your ScratchX distributor.</p>
    <p>Best regards,<br>ScratchX Team</p>
  `;
  try {
    await transporter.sendMail({ from: EMAIL_FROM_ADDRESS, to: userEmail, subject, html });
    await EmailLog.create({ recipient: userEmail, templateName: 'renewalReminder', subject, status: 'sent', metadata: { daysLeft } });
    return { success: true };
  } catch (error) {
    console.error('Error sending renewal reminder email:', error);
    await EmailLog.create({ recipient: userEmail, templateName: 'renewalReminder', subject, status: 'failed', error: error.message, metadata: { daysLeft } }).catch(() => {});
    return { success: false };
  }
}

/**
 * Send entitlement expired email (no more scratches available)
 */
export async function sendEntitlementExpiredEmail(userEmail, merchantName) {
  const html = `
    <h2 style="color: #ef4444;">🚨 Scratch Entitlement Expired</h2>
    <p>Hi ${merchantName},</p>
    <p style="font-size: 16px; color: #ef4444; font-weight: bold;">Your unlimited scratches have expired. Your account is now out of scratches.</p>
    <div style="background: #fef2f2; padding: 20px; border-radius: 8px; margin: 20px 0; border-left: 4px solid #ef4444;">
      <p><strong>What This Means:</strong></p>
      <ul>
        <li>You cannot create new campaigns</li>
        <li>You cannot activate or allocate scratches to existing campaigns</li>
        <li>Active campaigns cannot receive new scratch assignments</li>
      </ul>
      <p><strong>How to Restore Access:</strong> Purchase a scratch pack immediately to resume campaign operations.</p>
    </div>
    <h3>Available Scratch Packs:</h3>
    <ul style="font-size: 14px;">
      <li><strong>1K Scratches</strong> - ₹49.99 (perfect for testing)</li>
      <li><strong>5K Scratches</strong> - ₹224.99 (10% discount)</li>
      <li><strong>10K Scratches</strong> - ₹399.99 (20% discount) ⭐ Best Value</li>
      <li><strong>50K Scratches</strong> - ₹1799.99 (25% discount) (bulk purchase)</li>
    </ul>
    <p><a href="${process.env.APP_URL}/billing/scratch-packs" style="background: #ef4444; color: white; padding: 12px 24px; border-radius: 6px; text-decoration: none; display: inline-block; font-weight: bold; font-size: 16px;">Buy Scratches Now</a></p>
    <p>Questions? Reply to this email or contact our support team at support@scratchx.app</p>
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
 * A Distributor appointed through an approved APPOINT_DISTRIBUTOR request. The account
 * has no password yet: the email sends them to "Forgot password" to set one, so no
 * password or reset token ever travels in this email.
 */
export async function sendDistributorAppointedEmail(email, name, companyName) {
  const appUrl = process.env.APP_URL || 'http://localhost:3000';
  const html = `
    <h2>Welcome to ScratchX</h2>
    <p>Hi ${escapeHtml(name)},</p>
    <p>${escapeHtml(companyName)} is now a ScratchX distributor.</p>
    <div style="background: #f0f0f0; padding: 20px; border-radius: 8px; margin: 20px 0;">
      <p><strong>Login email:</strong> ${escapeHtml(email)}</p>
    </div>
    <p>To set your password, open the link below and enter this email. We'll send you a reset link.</p>
    <p><a href="${appUrl}/auth/reset-password" style="background: #ef9e1b; color: white; padding: 10px 20px; border-radius: 6px; text-decoration: none; display: inline-block;">Set your password</a></p>
    <p>Best regards,<br>ScratchX Team</p>
  `;
  const subject = 'Your ScratchX distributor account is ready';
  try {
    await transporter.sendMail({ from: EMAIL_FROM_ADDRESS, to: email, subject, html });
    await EmailLog.create({ recipient: email, templateName: 'distributorAppointed', subject, status: 'sent', metadata: { companyName } });
    return { success: true };
  } catch (error) {
    console.error('Error sending distributor appointed email:', error);
    await EmailLog.create({
      recipient: email,
      templateName: 'distributorAppointed',
      status: 'failed',
      error: error.message,
      metadata: { companyName },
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
