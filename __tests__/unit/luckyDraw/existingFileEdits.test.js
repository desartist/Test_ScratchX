import fs from 'fs';
import path from 'path';
import SubscriptionPlan from '@/models/subscriptionPlanModel';

const read = (file) => fs.readFileSync(path.join(process.cwd(), file), 'utf8');

describe('subscription plan flag', () => {
  it('has a canUseLuckyDraw feature that defaults to off', () => {
    const schemaPath = SubscriptionPlan.schema.path('features.canUseLuckyDraw');
    expect(schemaPath).toBeDefined();
    expect(schemaPath.options.default).toBe(false);
  });

  it('is enabled on Smart and off on Core in the seeded plans', () => {
    // The plan definitions live in lib/seeds/subscriptionPlanDefinitions.js, shared by
    // scripts/seed-subscription-plans.js and the demo seed.
    const { SUBSCRIPTION_PLAN_DEFINITIONS } = require('@/lib/seeds/subscriptionPlanDefinitions');
    const flag = Object.fromEntries(SUBSCRIPTION_PLAN_DEFINITIONS.map((p) => [p.name, p.features.canUseLuckyDraw]));
    expect(flag).toEqual({ Core: false, Smart: true });
    expect(read('scripts/seed-subscription-plans.js')).toContain('upsertSubscriptionPlans(SubscriptionPlan');
  });
});

describe('middleware', () => {
  const source = read('middleware.js');

  it('protects the merchant pages and API', () => {
    expect(source).toContain("pathname.startsWith('/lucky-draws')");
    expect(source).toContain("pathname.startsWith('/api/lucky-draws')");
    // The matcher is catch-all since Demo Mode; the paths the product rules run on are the old
    // matcher list, kept as LEGACY_PREFIXES (proved equal to the old matcher in __tests__/unit/demoMode).
    const { isLegacyPath } = require('@/middleware');
    for (const path of ['/lucky-draws', '/lucky-draws/new', '/api/lucky-draws/campaigns']) {
      expect(isLegacyPath(path)).toBe(true);
    }
  });

  it('applies the store and subscription gates to the merchant pages', () => {
    const gates = source.slice(source.indexOf('SUBSCRIPTION_REQUIRED_ROUTES'), source.indexOf('ONBOARDING_BYPASS'));
    expect(gates.match(/'\/lucky-draws'/g)).toHaveLength(2);
  });

  it('leaves the public customer page, customer API and cron out of the matcher', () => {
    // With the demo flag off these pass straight through middleware, untouched.
    const { isLegacyPath } = require('@/middleware');
    for (const path of ['/lucky-draw/abc', '/lucky-draw/abc/reveal', '/api/customer/lucky-draw/otp', '/api/cron/lucky-draw']) {
      expect(isLegacyPath(path)).toBe(false);
    }
  });
});

describe('dashboard navigation', () => {
  const source = read('components/dashboards/DashboardLayout.js');

  it('shows the Lucky Draw items only behind the feature flag', () => {
    expect(source).toMatch(/import \{[^}]*LUCKY_DRAW_ENABLED[^}]*\} from "@\/lib\/featureFlags"/);
    // The retailer's Campaigns group: Instant Win, Lucky Draw and prize redemption under it.
    expect(source).toContain('{ label: "Instant Win", href: "/campaign" }');
    expect(source).toMatch(/label: "Lucky Draw",\s*href: "\/lucky-draws"/);
    expect(source).not.toMatch(/label: "Lucky Draw",\s*href: "\/lucky-draws",\s*iconKey/);
    // Customer codes and the live QR screen are on each draw's page, not a menu item.
    expect(source).not.toContain('"Customer QR & codes"');
    expect(source).toContain('{ label: "Redeem prizes", href: "/lucky-draws/redeem" }');
    // No Lucky Draw items in the Manager / store staff menus.
    expect(source).not.toContain('"Lucky Draw Entries"');
    expect(source).not.toContain('"Lucky Draw Prizes"');
    expect(source).toContain('label: "Lucky Draws", href: "/admin-lucky-draws"');
    // Merchant and Super Admin only, each behind the flag.
    expect(source.match(/LUCKY_DRAW_ENABLED\s*\?/g)).toHaveLength(2);
  });

  it('shows the header create button only on the campaign list pages', () => {
    expect(source).toContain('const onCampaignList = pathname === "/campaign";');
    expect(source).toContain('const onLuckyDrawList = pathname === "/lucky-draws";');
    expect(source).toContain('canManageSubscription && (onCampaignList || onLuckyDrawList) &&');
    expect(source).toContain('{onLuckyDrawList ? "Create Lucky Draw" : "Create Campaign"}');
    expect(source).not.toContain('"Create New"');
  });
});
