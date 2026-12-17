// GET ?format=json|csv: pincodes where the network has retailers or leads, against the pincodes and
// cities its territories cover — gaps first. Super_Admin may view with ?superDistributorId=.
import { ok, errorResponse, requireNetworkViewer } from '@/lib/network/http';
import { toCsv, csvResponse } from '@/lib/csv';
import { coverageReport, COVERAGE_COLUMNS } from '@/lib/services/network/territoryTools';

export async function GET(request) {
  try {
    const { scope, error } = await requireNetworkViewer(request);
    if (error) return error;
    const report = await coverageReport(scope);
    if (new URL(request.url).searchParams.get('format') === 'csv') return csvResponse(toCsv(report.rows, COVERAGE_COLUMNS), 'scratchx-territory-coverage.csv');
    return ok(report);
  } catch (err) {
    return errorResponse(err);
  }
}
