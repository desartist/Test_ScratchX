"use client";

import React from "react";
import { LogOut } from "lucide-react";
import { useAuthContext } from "@/components/auth/AuthContext";
import { useMerchantAccountQuery } from "@/hooks/queries/useMerchantAccountQuery";
import SettingsProfileCard from "@/components/settings/SettingsProfileCard";
import SettingsAccountCard from "@/components/settings/SettingsAccountCard";
import SettingsSubscriptionCard from "@/components/settings/SettingsSubscriptionCard";
import SettingsSecurityCard from "@/components/settings/SettingsSecurityCard";
import SettingsNotificationCard from "@/components/settings/SettingsNotificationCard";
import SettingsBusinessCard from "@/components/settings/SettingsBusinessCard";
import SettingsPaymentDetailsCard from "@/components/settings/SettingsPaymentDetailsCard";
import SettingsSocialLinksCard from "@/components/settings/SettingsSocialLinksCard";
import DistributorPaymentInfoCard from "@/components/settings/DistributorPaymentInfoCard";
import DangerZoneCard from "@/components/settings/DangerZoneCard";
import ActiveSessionsCard from "@/components/settings/ActiveSessionsCard";
import styles from "./settings.module.css";

// Business Info and Subscription are Merchant concepts (profile.businessModel,
// businessInfo.*, plan billing) — meaningless for a store-scoped account.
const STORE_ROLES = ["Store_Manager", "Store_Staff"];

export default function SettingsPage() {
  const { account, logout } = useAuthContext();
  const { data, isPending: loading } = useMerchantAccountQuery(account?.id, account?.role);
  const merchant = data?.account || account;
  const isStoreRole = STORE_ROLES.includes(merchant?.role);


  if (!loading && !merchant) {
    return (
      <div className={styles.container}>
        <div className={styles.error}>
          Unable to load settings. Please try again.
        </div>
      </div>
    );
  }

  return (
    <div className={styles.container}>
      {/* Header */}
      <div className={styles.header}>
        <div className={styles.headerIcon}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="8" r="4"/>
            <path d="M20 21a8 8 0 1 0-16 0"/>
          </svg>
        </div>
        <div className={styles.headerText}>
          <h1 className={styles.title}>Settings & Account</h1>
          <p className={styles.subtitle}>
            Manage your profile, subscription, security and account preferences.
          </p>
        </div>
      </div>

      {/* Main Content */}
      <div className={styles.mainGrid}>
        {/* Left Column */}
        <div className={styles.leftColumn}>
          {/* Profile Card */}
          <SettingsProfileCard merchant={merchant} />

          {/* Business Information Card - not applicable to store accounts */}
          {!isStoreRole && <SettingsBusinessCard merchant={merchant} />}

          {/* Social Media — the retailer's own pages, shown to their customers
              on the Instant Win reward screens */}
          {merchant?.role === "Merchant" && (
            <SettingsSocialLinksCard key={merchant?._id} socialLinks={merchant?.socialLinks} />
          )}

          {/* Payment Details Card — Distributor fills this in so the
              retailers/wholesalers they manage can pay them directly */}
          {merchant?.role === "Distributor" && (
            <SettingsPaymentDetailsCard paymentDetails={merchant?.paymentDetails} />
          )}
        </div>

        {/* Right Column */}
        <div className={styles.rightColumn}>
          {/* Account Information Card */}
          <SettingsAccountCard merchant={merchant} />

          {/* Distributor's payment details — read-only, shown to the
              Merchant (retailer/wholesaler) so they know how to pay them */}
          {merchant?.role === "Merchant" && <DistributorPaymentInfoCard />}

          {/* Subscription Card - not applicable to distributor or store accounts */}
          {merchant?.role !== "Distributor" && !isStoreRole && (
            <SettingsSubscriptionCard merchant={merchant} />
          )}

          {/* Security Card — password is set by the business owner for store
              accounts, not self-serviceable, so hide it for Store_Manager/Staff */}
          {!isStoreRole && <SettingsSecurityCard />}

          {/* Notification Preferences Card */}
          <SettingsNotificationCard />

          {/* Active Sessions Card */}
          <ActiveSessionsCard />
        </div>
      </div>

      {/* Danger Zone */}
      <DangerZoneCard merchant={merchant} />

      {/* Logout */}
      <button onClick={logout} className={styles.logoutBtn}>
        <LogOut size={18} />
        Log Out
      </button>
    </div>
  );
}
