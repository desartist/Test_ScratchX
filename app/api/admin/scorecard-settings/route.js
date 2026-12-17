// Super_Admin: network settings — scorecard weights (each set must add up to 100), default
// renewal/activation targets, the target limit multiplier and the metric windows.
import { ok, errorResponse, readJson, requireSuperAdmin, requireReason } from '@/lib/network/http';
import { ValidationError } from '@/lib/errors';
import { logAdminAction } from '@/lib/services/platformAuditService';
import { getPlatformSettings } from '@/lib/services/platformSettingsService';
import { networkSettings, invalidateNetworkMetrics } from '@/lib/services/network/metrics';
import { SD_COMPONENTS, DISTRIBUTOR_COMPONENTS, weightsProblem } from '@/lib/network/scorecardConfig';

const NUMBERS = {
  activeWindowDays: [1, 365],
  renewalGraceDays: [0, 90],
  upcomingRenewalDays: [1, 365],
  atRiskInactiveDays: [7, 180],
  escalationSlaHours: [1, 720],
  complianceFlagLow: [0, 100],
  complianceFlagMedium: [0, 100],
  complianceFlagHigh: [0, 100],
  compliancePolicyRejection: [0, 100],
  complianceDocumentRejected: [0, 100],
  forecastNewLead: [0, 100],
  forecastContacted: [0, 100],
  forecastMeetingScheduled: [0, 100],
  forecastDemoCompleted: [0, 100],
  forecastProposalShared: [0, 100],
  forecastNegotiation: [0, 100],
  targetMaxMultiplier: [1, 10],
  defaultRenewalTarget: [0, 100],
  defaultActivationTarget: [0, 100],
};

export async function GET() {
  try {
    const { error } = await requireSuperAdmin();
    if (error) return error;
    return ok({ settings: await networkSettings(), sdComponents: SD_COMPONENTS, distributorComponents: DISTRIBUTOR_COMPONENTS });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function PATCH(request) {
  try {
    const { account, error } = await requireSuperAdmin();
    if (error) return error;
    const body = await readJson(request);
    const reason = requireReason(body);
    const set = {};
    for (const [field, [min, max]] of Object.entries(NUMBERS)) {
      if (body[field] === undefined) continue;
      const value = Number(body[field]);
      if (!Number.isFinite(value) || value < min || value > max) throw new ValidationError(`${field} must be between ${min} and ${max}.`);
      set[`network.${field}`] = value;
    }
    if (body.sdCanSeeSubordinateEarnings !== undefined) set['network.sdCanSeeSubordinateEarnings'] = !!body.sdCanSeeSubordinateEarnings;
    if (body.sdScorecardWeights !== undefined) {
      const problem = weightsProblem(body.sdScorecardWeights, SD_COMPONENTS);
      if (problem) throw new ValidationError(`Super Distributor weights: ${problem}`);
      set['network.sdScorecardWeights'] = body.sdScorecardWeights;
    }
    if (body.distributorScorecardWeights !== undefined) {
      const problem = weightsProblem(body.distributorScorecardWeights, DISTRIBUTOR_COMPONENTS);
      if (problem) throw new ValidationError(`Distributor weights: ${problem}`);
      set['network.distributorScorecardWeights'] = body.distributorScorecardWeights;
    }
    if (!Object.keys(set).length) throw new ValidationError('Nothing to change.');

    const before = await networkSettings();
    const settings = await getPlatformSettings();
    settings.set(set);
    settings.updatedBy = account._id;
    await settings.save();
    invalidateNetworkMetrics();
    const after = await networkSettings();
    await logAdminAction({ account, module: 'Settings', action: 'Updated network scorecard settings', request, targetType: 'PlatformSettings', targetId: settings._id, targetLabel: 'Network', before, after, reason });
    return ok({ settings: after });
  } catch (err) {
    return errorResponse(err);
  }
}
