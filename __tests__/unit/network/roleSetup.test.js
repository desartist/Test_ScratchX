/**
 * P0 step 1: the Super_Distributor role exists end to end (enums, permissions,
 * routing, notifications), and self-service signup can't pick its own role.
 */
jest.mock('@/lib/connectDB', () => ({ connectDB: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/setAuthSession', () => ({ setAuthSession: jest.fn().mockResolvedValue(undefined) }));

import mongoose from 'mongoose';
import Account from '@/models/accountModel';
import Session from '@/models/sessionModel';
import Notification from '@/models/notificationModel';
import {
  ROLES,
  PERMISSIONS,
  ROLE_DASHBOARD,
  ROLE_HOME,
  dashboardForRole,
  hasPermission,
} from '@/lib/permissions';
import { notificationOwnerType } from '@/lib/ownerType';
import { POST as passwordSignup } from '@/app/api/auth/password-signup/route';

describe('Super_Distributor role wiring', () => {
  it('is a known role with its own dashboard', () => {
    expect(ROLES.SUPER_DISTRIBUTOR).toBe('Super_Distributor');
    expect(ROLE_DASHBOARD.Super_Distributor).toBe('/sd-overview');
    expect(ROLE_HOME.Super_Distributor).toBe('/dashboard');
    expect(dashboardForRole('Super_Distributor')).toBe('/sd-overview');
    expect(dashboardForRole('super distributor')).toBe('/sd-overview');
    // Existing roles are unchanged.
    expect(dashboardForRole('Distributor')).toBe('/distributor-overview');
    expect(dashboardForRole('Super_Admin')).toBe('/admin-overview');
  });

  it('can read its network and raise requests, but holds no final-action permission', () => {
    expect(hasPermission('Super_Distributor', 'network:read')).toBe(true);
    expect(hasPermission('Super_Distributor', 'approval:request')).toBe(true);
    expect(PERMISSIONS.Super_Distributor).not.toContain('*');
    const finalActions = [
      'merchant:create', 'merchant:update', 'merchant:suspend', 'subscription:assign',
      'subscription:purchase', 'campaign:create', 'campaign:update', 'campaign:delete',
      'scan:redeem', 'commission:read', 'lead:assign', 'sales_executive:manage',
    ];
    for (const permission of finalActions) {
      expect(hasPermission('Super_Distributor', permission)).toBe(false);
    }
  });

  it('is accepted by the Account and Session role enums', async () => {
    const sd = await Account.create({
      email: 'sd@example.test',
      role: 'Super_Distributor',
      status: 'active',
      profile: { companyName: 'Region Co', canRegisterRetailers: false },
    });
    expect(sd.superDistributorId).toBeNull();
    expect(sd.assignedSalesExecutiveId).toBeNull();
    expect(sd.profile.canRegisterRetailers).toBe(false);

    const session = await Session.create({ accountId: sd._id, role: 'Super_Distributor' });
    expect(session.role).toBe('Super_Distributor');
  });

  it('files notifications under an exact owner type', async () => {
    expect(notificationOwnerType('Super_Distributor')).toBe('super_distributor');
    expect(notificationOwnerType('Distributor')).toBe('distributor');
    expect(notificationOwnerType('Merchant')).toBe('merchant');
    expect(notificationOwnerType('Sales_Executive')).toBe('sales_executive');
    expect(notificationOwnerType(undefined)).toBe('merchant');

    const note = await Notification.create({
      ownerId: new mongoose.Types.ObjectId(),
      ownerType: 'super_distributor',
      type: 'system_alert',
      title: 'Hello',
      message: 'Test',
    });
    expect(note.ownerType).toBe('super_distributor');
  });
});

describe('password signup', () => {
  const signup = (body) =>
    passwordSignup(
      new Request('http://localhost/api/auth/password-signup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    );

  it.each(['Super_Admin', 'Super_Distributor', 'Distributor'])(
    'ignores a requested %s role and creates a Merchant',
    async (role) => {
      const email = `signup-${role.toLowerCase()}@example.test`;
      const res = await signup({ email, password: 'Str0ng!Passw0rd', firstName: 'A', lastName: 'B', role });
      expect(res.status).toBe(201);
      const created = await Account.findOne({ email });
      expect(created.role).toBe('Merchant');
    }
  );
});
