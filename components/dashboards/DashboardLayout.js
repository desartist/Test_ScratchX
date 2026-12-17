"use client";
import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown, Wrench, LayoutDashboard, Network, Store, IndianRupee, MoreHorizontal } from "lucide-react";
import { useAuthContext } from "@/components/auth/AuthContext";
import { useNotificationsQuery } from "@/hooks/queries/useNotificationsQuery";
import { usePlatformSettingsQuery } from "@/hooks/queries/usePlatformSettingsQuery";
import { useApprovalCountsQuery } from "@/hooks/queries/useApprovalsQuery";
import {
  getAccountDisplayName,
  getAccountInitials,
} from "@/lib/accountDisplay";
import PlanStatusCard from "@/components/sidebar/PlanStatusCard";
import PlatformNoticeModal from "@/components/policy/PlatformNoticeModal";
import {
  IconCart,
  IconChart,
  IconDashboard,
  IconLogout,
  IconReceipt,
  IconSettings,
  IconShield,
  IconStore,
  IconUsers,
  IconWallet,
} from "./shared/NavIcons";
import styles from "./DashboardLayout.module.css";
import { SALES_EXECUTIVE_ENABLED, LUCKY_DRAW_ENABLED } from "@/lib/featureFlags";

const NAV_ICONS = {
  dashboard: IconDashboard,
  users: IconUsers,
  analytics: IconChart,
  settings: IconSettings,
  merchants: IconStore,
  sales: IconChart,
  commission: IconWallet,
  staff: IconUsers,
  customers: IconUsers,
  operations: IconReceipt,
  transactions: IconReceipt,
  campaigns: IconReceipt,
  stores: IconStore,
  studio: IconDashboard,
  support: IconUsers,
  notice: IconShield,
  marketplace: IconCart,
};

function isNavItemActive(pathname, href) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** The href of the sub-item that best matches the page (the longest one that matches), or null. */
function activeChildHref(pathname, children = []) {
  return children
    .map((child) => child.href)
    .filter((href) => isNavItemActive(pathname, href))
    .sort((a, b) => b.length - a.length)[0] ?? null;
}

function isNavGroupDefaultExpanded(pathname, item) {
  return (
    isNavItemActive(pathname, item.href) ||
    (item.children || []).some((child) => isNavItemActive(pathname, child.href))
  );
}

const SD_TABS = [
  { label: "Overview", href: "/sd-overview", icon: LayoutDashboard },
  { label: "Network", href: "/sd-network", icon: Network },
  { label: "Retailers", href: "/sd-retailers", icon: Store },
  { label: "Revenue", href: "/sd-revenue", icon: IndianRupee },
];

export default function DashboardLayout({ children, role }) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  // NOTE: store-ownership is NOT checked here. app/(dashboard)/layout.js is a
  // server component that already resolves it authoritatively (merchantHasStore
  // cookie, falling back to a Store.countDocuments query) and renders a bare
  // wrapper *without* this component when the merchant has no store. By the
  // time we mount, the answer is always "yes".
  //
  // A client-side copy of that check used to live here, seeded from
  // document.cookie in a useState initializer. That initializer also runs
  // during the hydration render, where `document` exists — so the server
  // rendered null and the client rendered the whole shell, which is a
  // hydration mismatch. It also meant the merchant dashboard chrome was never
  // server-rendered at all.
  const pathname = usePathname();
  // The header's create button shows only on the campaign list pages: "Create Campaign" on the
  // Instant Win list, "Create Lucky Draw" on the Lucky Draw list.
  const onCampaignList = pathname === "/campaign";
  const onLuckyDrawList = pathname === "/lucky-draws";
  const { account, logout } = useAuthContext();
  const { data: notificationsData } = useNotificationsQuery();
  const unreadNotifications = notificationsData?.unread || 0;
  const { data: platformSettingsData } = usePlatformSettingsQuery();
  const maintenanceMode = platformSettingsData?.maintenanceMode;
  // What is waiting in the approval system, for the menu badges (network roles only).
  const { data: approvalCounts } = useApprovalCountsQuery(["Super_Admin", "Super_Distributor", "Distributor"].includes(role));
  const approvalBadge = approvalCounts?.total || 0;
  // Gate only applies post-hydration — the server render never has this
  // query's data, so gating on it during the initial client render (which
  // must match the server) would throw a hydration mismatch.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  // Explicit expand/collapse overrides for nav items with sub-items — when a
  // href isn't in here, expansion falls back to whether the user is
  // currently on that item or one of its children (see isNavGroupExpanded).
  const [expandedNavGroups, setExpandedNavGroups] = useState({});

  // Platform-wide maintenance mode (Super_Admin always bypasses so they can
  // manage the platform while it's shown to everyone else).
  if (mounted && maintenanceMode?.enabled && role !== "Super_Admin") {
    return (
      <div className={styles.maintenancePage}>
        <div className={styles.maintenanceCard}>
          <div className={styles.maintenanceIcon}>
            <Wrench size={26} />
          </div>
          <h2>ScratchX is under maintenance</h2>
          <p>{maintenanceMode.message || "We're making some improvements. Please check back shortly."}</p>
        </div>
      </div>
    );
  }

  const getDashboardHref = () => {
    switch (role) {
      case "Merchant":
        return "/merchant-overview";
      case "Super_Distributor":
        return "/sd-overview";
      case "Distributor":
        return "/distributor-overview";
      case "Sales_Executive":
        return "/my-leads";
      case "Super_Admin":
        return "/admin-overview";
      case "Store_Manager":
      case "Store_Staff":
        return "/store-dashboard";
      default:
        return "/dashboard";
    }
  };

  const getNavItems = () => {
    const baseItems = [
      { label: "Dashboard", href: getDashboardHref(), iconKey: "dashboard" },
    ];

    switch (role) {
      case "Super_Admin":
        return {
          primary: [
            ...baseItems,
            { label: "Distributors", href: "/distributors", iconKey: "users" },
            {
              // Super Distributor regional network (docs/super-distributor.md)
              label: "Network",
              href: "/admin-network",
              iconKey: "users",
              badge: approvalBadge,
              children: [
                { label: "Overview", href: "/admin-network" },
                { label: "Super Distributors", href: "/admin-super-distributors" },
                { label: "Regions", href: "/admin-regions" },
                { label: "Approvals", href: "/admin-approvals", badge: approvalBadge },
                { label: "Scorecard settings", href: "/admin-network-settings" },
                { label: "Commission and payouts", href: "/admin-payouts" },
                { label: "Compliance", href: "/admin-compliance" },
                { label: "Feedback", href: "/admin-feedback" },
              ],
            },
            { label: "Retailers", href: "/retailers", iconKey: "merchants" },
            { label: "Stores", href: "/admin-stores", iconKey: "stores" },
            {
              label: "Campaigns",
              href: "/campaign-intelligence",
              iconKey: "campaigns",
            },
            {
              label: "Scratch Inventory",
              href: "/scratch-economy",
              iconKey: "commission",
            },
            {
              label: "Subscriptions",
              href: "/subscriptions",
              iconKey: "transactions",
            },
            {
              label: "Payments & Revenue",
              href: "/revenue",
              iconKey: "analytics",
            },
            { label: "Customers", href: "/admin-customers", iconKey: "customers" },
            {
              label: "QR & Redemptions",
              href: "/admin-redemptions",
              iconKey: "sales",
            },
            ...(LUCKY_DRAW_ENABLED ? [{ label: "Lucky Draws", href: "/admin-lucky-draws", iconKey: "campaigns" }] : []),
            {
              label: "Support & Operations",
              href: "/admin-support",
              iconKey: "operations",
            },
            {
              label: "Notifications",
              href: "/admin-notifications",
              iconKey: "notice",
            },
            {
              label: "Reports & Exports",
              href: "/admin-reports",
              iconKey: "studio",
            },
            {
              label: "Team & Roles",
              href: "/admin-team",
              iconKey: "staff",
            },
            {
              label: "Audit Logs",
              href: "/admin-audit-logs",
              iconKey: "notice",
            },
            {
              label: "Platform Settings",
              href: "/admin-settings",
              iconKey: "settings",
            },
          ],
          secondary: [],
        };
      case "Super_Distributor":
        // Regional supervisor: read-only over their network, plus Requests and
        // their distributors' targets.
        return {
          primary: [
            ...baseItems,
            { label: "Network", href: "/sd-network", iconKey: "users" },
            { label: "Territories", href: "/sd-territories", iconKey: "stores" },
            { label: "Leads", href: "/sd-leads", iconKey: "customers" },
            { label: "Tasks", href: "/tasks", iconKey: "campaigns" },
            { label: "Retailers", href: "/sd-retailers", iconKey: "merchants" },
            { label: "Campaigns", href: "/sd-campaigns", iconKey: "campaigns" },
            { label: "Revenue", href: "/sd-revenue", iconKey: "analytics" },
            { label: "Earnings", href: "/sd-earnings", iconKey: "commission" },
            { label: "Scorecard", href: "/sd-scorecard", iconKey: "commission" },
            { label: "Targets", href: "/sd-targets", iconKey: "campaigns" },
            { label: "Requests", href: "/requests", iconKey: "operations", badge: approvalBadge },
            { label: "Support", href: "/tickets", iconKey: "support" },
            { label: "Compliance", href: "/sd-compliance", iconKey: "operations" },
            { label: "Feedback", href: "/feedback", iconKey: "support" },
            { label: "Reports", href: "/sd-reports", iconKey: "studio" },
          ],
          secondary: [
            { label: "Notifications", href: "/notifications", iconKey: "operations" },
            { label: "Settings", href: "/settings", iconKey: "settings" },
          ],
        };
      case "Distributor":
        // Each group below is one L2 dropdown — same pattern as Merchant's
        // "ScratchX Studio" > "WhatsApp Templates": the row itself is a
        // real link (to the group's primary page) plus a chevron that
        // expands the rest of the group underneath it. Dashboard alone
        // stays a plain flat item, same as every other role's baseItems.
        return {
          primary: [
            ...baseItems,
            {
              label: "Growth Pipeline",
              href: "/leads",
              iconKey: "customers",
              children: [
                { label: "Leads", href: "/leads" },
                { label: "Demo Follow-ups", href: "/demo-follow-ups" },
                { label: "Tasks", href: "/tasks" },
                // Hidden until the Sales Executive feature is finished.
                ...(SALES_EXECUTIVE_ENABLED
                  ? [{ label: "Sales Executives", href: "/sales-executives" }]
                  : []),
              ],
            },
            {
              label: "Retailer Success",
              href: "/retailers",
              iconKey: "merchants",
              children: [
                { label: "Retailers", href: "/retailers" },
                { label: "Retailer Activation", href: "/retailer-activation" },
                { label: "Campaign Support", href: "/campaign-support" },
                { label: "Retailer Activity", href: "/retailer-activity" },
              ],
            },
            {
              label: "Scratch & Plan Sales",
              href: "/distributor-inventory",
              iconKey: "commission",
              children: [
                { label: "Scratch Inventory", href: "/distributor-inventory" },
                { label: "Buy Scratches", href: "/marketplace" },
                { label: "Sell / Allocate", href: "/sell-allocate" },
                { label: "Plan Sales", href: "/distributor/orders" },
              ],
            },
            {
              label: "Finance",
              href: "/payments",
              iconKey: "analytics",
              children: [
                { label: "Payments", href: "/payments" },
                { label: "Earnings", href: "/commissions" },
                { label: "Seat Requests", href: "/seat-requests" },
              ],
            },
            {
              label: "Reports & Account",
              href: "/distributor-reports",
              iconKey: "studio",
              children: [
                { label: "Reports", href: "/distributor-reports" },
                { label: "Performance reviews", href: "/performance" },
                { label: "Feedback", href: "/feedback" },
                // Tickets go to the Super Distributor first (P1 step 6).
                { label: "Support", href: "/tickets" },
                { label: "Settings", href: "/settings" },
              ],
            },
          ],
          secondary: [
            // Requests that only ScratchX can approve (lib/services/approvals).
            { label: "Requests", href: "/requests", iconKey: "transactions", badge: approvalBadge },
            {
              label: "Notifications",
              href: "/notifications",
              iconKey: "operations",
            },
          ],
        };
      case "Sales_Executive":
        // The Sales Executive's working menu (spec KRA 04). Home is My Leads.
        return {
          primary: [
            { label: "My Leads", href: "/my-leads", iconKey: "customers" },
            { label: "Follow-ups", href: "/demo-follow-ups", iconKey: "campaigns" },
            { label: "Tasks", href: "/tasks", iconKey: "operations" },
            { label: "My Retailers", href: "/my-retailers", iconKey: "merchants" },
            { label: "My Performance", href: "/my-performance", iconKey: "analytics" },
            { label: "Support", href: "/tickets", iconKey: "support" },
          ],
          secondary: [
            { label: "Notifications", href: "/notifications", iconKey: "operations" },
            { label: "Settings", href: "/settings", iconKey: "settings" },
          ],
        };
      case "Merchant":
        return {
          primary: [
            ...baseItems,
            {
              label: "Campaigns",
              href: "/campaign",
              iconKey: "campaigns",
              // Both campaign kinds sit under Campaigns: Instant Win (the scratch campaigns) and Lucky
              // Draw, plus the Lucky Draw prize redemption the retailer runs at the counter. Customer
              // codes and the live QR screen are on each draw's page.
              ...(LUCKY_DRAW_ENABLED
                ? {
                    children: [
                      { label: "Instant Win", href: "/campaign" },
                      { label: "Lucky Draw", href: "/lucky-draws" },
                      { label: "Redeem prizes", href: "/lucky-draws/redeem" },
                    ],
                  }
                : {}),
            },
            { label: "Customers", href: "/customers", iconKey: "customers" },
            { label: "Analytics", href: "/analytics", iconKey: "analytics" },
            { label: "Stores", href: "/stores", iconKey: "stores" },
            {
              label: "ScratchX Studio",
              href: "/studio",
              iconKey: "studio",
              children: [
                { label: "WhatsApp Templates", href: "/studio/whatsapp-templates" },
              ],
            },
          ],
          secondary: [
            {
              label: "Notifications",
              href: "/notifications",
              iconKey: "operations",
            },
            {
              label: "Subscription",
              href: "/subscription",
              iconKey: "commission",
            },
            // { label: "Billing", href: "/billing", iconKey: "transactions" },
            { label: "Team Access", href: "/team", iconKey: "users" },
            { label: "Help & Support", href: "/support", iconKey: "support" },
            { label: "Settings", href: "/settings", iconKey: "settings" },
          ],
        };
      case "Manager":
        return {
          primary: [
            ...baseItems,
            { label: "Campaigns", href: "/campaign", iconKey: "campaigns" },
            // Lucky Draw lives in the retailer panel only (under Campaigns there).
            { label: "Customers", href: "/customers", iconKey: "customers" },
            {
              label: "Stores Analytics",
              href: "/store-analytics",
              iconKey: "analytics",
            },
            {
              label: "ScratchX Studio",
              href: "/studio",
              iconKey: "studio",
              children: [
                { label: "WhatsApp Templates", href: "/studio/whatsapp-templates" },
              ],
            },
            {
              label: "QR & Promotions",
              href: "/qr-promotions",
              iconKey: "campaigns",
            },
            { label: "Staff Management", href: "/staff", iconKey: "staff" },
            { label: "Support", href: "/support", iconKey: "support" },
          ],
          secondary: [
            {
              label: "Notifications",
              href: "/notifications",
              iconKey: "operations",
            },
            {
              label: "Redemption Logs",
              href: "/redemptions",
              iconKey: "transactions",
            },
            {
              label: "Store Settings",
              href: "/store-settings",
              iconKey: "settings",
            },
          ],
        };
      case "Store_Manager":
      case "Store_Staff":
        return {
          primary: [
            ...baseItems,
            { label: "Campaigns", href: "/store-campaigns", iconKey: "campaigns" },
            // Lucky Draw lives in the retailer panel only (under Campaigns there).
            // { label: "Redemptions", href: "/redemptions", iconKey: "operations" },
            // { label: "Inventory", href: "/store-inventory", iconKey: "commission" },
            { label: "Analytics", href: "/store-analytics", iconKey: "analytics" },
          ],
          secondary: [
            {
              label: "Notifications",
              href: "/notifications",
              iconKey: "operations",
            },
            { label: "Settings", href: "/settings", iconKey: "settings" },
          ],
        };
      default:
        return { primary: baseItems, secondary: [] };
    }
  };

  const getRoleLabel = () => {
    const roleMap = {
      Super_Admin: "Super Admin",
      Super_Distributor: "Super Distributor",
      Distributor: "Distributor",
      Sales_Executive: "Sales Executive",
      Merchant: "Merchant",
      Manager: "Manager",
      Store_Manager: "Store Manager",
      Store_Staff: "Store Staff",
    };
    return roleMap[role] || role;
  };

  const navItems = getNavItems();
  const displayName = account ? getAccountDisplayName(account) : "";
  const initials = account ? getAccountInitials(account) : "?";
  const canManageSubscription = role === "Merchant" || role === "Manager";

  // Renders one flat nav item (with its optional expand/collapse children) —
  // shared by both plain top-level items and items nested under a group
  // label, so the two render paths never drift apart.
  function renderPrimaryNavItem(item) {
    const isActive = isNavItemActive(pathname, item.href);
    const Icon = NAV_ICONS[item.iconKey] || IconDashboard;
    const hasChildren = item.children && item.children.length > 0;
    const isExpanded = hasChildren
      ? expandedNavGroups[item.href] ?? isNavGroupDefaultExpanded(pathname, item)
      : false;

    return (
      <div key={item.href} className={styles.navGroup}>
        <div className={styles.navItemRow}>
          <Link
            href={item.href}
            className={`${styles.navItem} ${isActive ? styles.navItemActive : ""} ${hasChildren ? styles.navItemWithChildren : ""}`}
            aria-current={isActive ? "page" : undefined}
            onClick={() => setSidebarOpen(false)}
          >
            <span className={styles.navIcon}><Icon /></span>
            {item.label}
            {item.badge ? <span className={styles.navBadge}>{item.badge}</span> : null}
          </Link>
          {hasChildren && (
            <button
              type="button"
              className={styles.navExpandBtn}
              onClick={() =>
                setExpandedNavGroups((prev) => ({ ...prev, [item.href]: !isExpanded }))
              }
              aria-label={isExpanded ? `Collapse ${item.label}` : `Expand ${item.label}`}
              aria-expanded={isExpanded}
            >
              <ChevronDown
                size={16}
                style={{
                  transform: isExpanded ? "rotate(180deg)" : "none",
                  transition: "transform 0.2s ease",
                }}
              />
            </button>
          )}
        </div>

        {hasChildren && isExpanded && (
          <div className={styles.navSubItems}>
            {item.children.map((child) => {
              // Only the closest match is highlighted: on /lucky-draws/redeem that is "Redeem prizes", not "Lucky Draw".
              const childActive = child.href === activeChildHref(pathname, item.children);
              return (
                <Link
                  key={child.href}
                  href={child.href}
                  className={`${styles.navSubItem} ${childActive ? styles.navSubItemActive : ""}`}
                  aria-current={childActive ? "page" : undefined}
                  onClick={() => setSidebarOpen(false)}
                >
                  {child.label}
                  {child.badge ? <span className={styles.navBadge}>{child.badge}</span> : null}
                </Link>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className={styles.container}>
      <PlatformNoticeModal />
      {sidebarOpen && (
        <div
          className={styles.backdrop}
          onClick={() => setSidebarOpen(false)}
          aria-hidden
        />
      )}
      <aside className={`${styles.sidebar} ${sidebarOpen ? styles.open : ""}`}>
        <div className={styles.sidebarHeader}>
          <Link href="/dashboard" className={styles.logo}>
            <img src="/horizontal_logo.webp" alt="ScratchX" className={styles.logoImg} />
          </Link>
          <button
            className={styles.mobileCloseBtn}
            onClick={() => setSidebarOpen(false)}
            aria-label="Close menu"
          >
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M19 12H5M12 19l-7-7 7-7" />
            </svg>
          </button>
        </div>

        {/* Scrollable middle: profile + nav */}
        <div className={styles.sidebarScrollArea}>
          <div className={styles.sidebarProfile}>
            <div className={styles.sidebarProfileHeader}>
              <div className={styles.sidebarProfileAvatar}>
                {account?.profileImage ? (
                  <img src={account.profileImage} alt="Profile" className={styles.sidebarProfileAvatarImg} />
                ) : (
                  initials
                )}
              </div>
              <div className={styles.sidebarProfileInfo}>
                <span className={styles.sidebarProfileName}>
                  {displayName || account?.email}
                </span>
                <span className={styles.sidebarProfileMember}>
                  Member since {account?.createdAt
                    ? new Date(account.createdAt).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '.')
                    : '—'}
                </span>
              </div>
            </div>
            {canManageSubscription && (
              <PlanStatusCard onNavigate={() => setSidebarOpen(false)} />
            )}
          </div>

          <nav className={styles.nav} aria-label="Main navigation">
            {navItems.primary.map((entry) => renderPrimaryNavItem(entry))}

            {navItems.secondary && navItems.secondary.length > 0 && (
              <>
                <div className={styles.navDivider}></div>
                {navItems.secondary.map((item) => {
                  const isActive = isNavItemActive(pathname, item.href);
                  const Icon = NAV_ICONS[item.iconKey] || IconDashboard;
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={`${styles.navItem} ${isActive ? styles.navItemActive : ""}`}
                      aria-current={isActive ? "page" : undefined}
                      onClick={() => setSidebarOpen(false)}
                    >
                      <span className={styles.navIcon}><Icon /></span>
                      {item.label}
                      {item.badge ? <span className={styles.navBadge}>{item.badge}</span> : null}
                    </Link>
                  );
                })}
              </>
            )}
          </nav>

          {/* Footer scrolls with nav */}
          <div className={styles.sidebarFooter}>
            <div className={styles.trustedFooter}>
              <div className={styles.trustedLogo}>
                <img src="/horizontal_logo.webp" alt="ScratchX" className={styles.trustedLogoImg} />
              </div>
              <div className={styles.trustedLabel}>TRUSTED BY</div>
              <div className={styles.trustedStats}>
                300+ Stores <span className={styles.trustedDivider}>|</span> 7+ Cities
              </div>
              <div className={styles.copyright}>
                © Copyright 2026 | Powered by Desartist
              </div>
              <Link
                href="/privacy-policy"
                className={styles.privacyPolicyLink}
                onClick={() => setSidebarOpen(false)}
              >
                Privacy Policy
              </Link>
            </div>
          </div>
        </div>
        {/* End scrollable middle */}
      </aside>

      <main className={styles.main}>
        <header className={styles.header}>
          <div className={styles.headerContent}>
            <button
              className={styles.mobileMenuBtn}
              onClick={() => setSidebarOpen(!sidebarOpen)}
              aria-label="Toggle menu"
            >
              <svg
                width="24"
                height="24"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <line x1="3" y1="6" x2="21" y2="6" />
                <line x1="3" y1="12" x2="21" y2="12" />
                <line x1="3" y1="18" x2="21" y2="18" />
              </svg>
            </button>
            <div>
              <h1 className={styles.roleTitle}>{displayName || account?.email}</h1>
            </div>
            <div className={styles.userInfo}>
              {canManageSubscription && (onCampaignList || onLuckyDrawList) && (
                <Link href={onLuckyDrawList ? "/lucky-draws/new" : "/campaign/new"} className={styles.createCampaignBtn}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
                  </svg>
                  {onLuckyDrawList ? "Create Lucky Draw" : "Create Campaign"}
                </Link>
              )}
              <Link href="/notifications" className={styles.notificationBtn} aria-label="Notifications">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/>
                  <path d="M13.73 21a2 2 0 0 1-3.46 0"/>
                </svg>
                {unreadNotifications > 0 && (
                  <span className={styles.notificationBadge}>
                    {unreadNotifications > 99 ? "99+" : unreadNotifications}
                  </span>
                )}
              </Link>
              {/* <div className={styles.userMeta}>
                <span className={styles.userName}>
                  {displayName || account?.email}
                </span>
                <span className={styles.userEmail}>{account?.email}</span>
              </div>
              <div className={styles.avatar} aria-hidden>
                {account?.profileImage ? (
                  <img src={account.profileImage} alt="Profile" className={styles.avatarImg} />
                ) : (
                  initials
                )}
              </div> */}
            </div>
          </div>
        </header>

        <div className={`${styles.content} ${role === "Super_Distributor" ? styles.contentWithTabBar : ""}`}>{children}</div>
      </main>

      {/* Super Distributor on a phone: bottom tab bar (the screens were designed for it).
          "More" opens the usual drawer with everything else. Hidden above 480px. */}
      {role === "Super_Distributor" && (
        <nav className={styles.tabBar} aria-label="Main">
          {SD_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = isNavItemActive(pathname, tab.href);
            return (
              <Link key={tab.href} href={tab.href} className={`${styles.tabBarItem} ${active ? styles.tabBarItemActive : ""}`} aria-current={active ? "page" : undefined}>
                <Icon size={20} />
                <span>{tab.label}</span>
              </Link>
            );
          })}
          <button type="button" className={styles.tabBarItem} onClick={() => setSidebarOpen(true)}>
            <MoreHorizontal size={20} />
            <span>More</span>
            {approvalBadge > 0 && <span className={styles.tabBarBadge}>{approvalBadge}</span>}
          </button>
        </nav>
      )}
    </div>
  );
}
