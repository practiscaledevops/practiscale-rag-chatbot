import {it,expect} from 'vitest';
import {isHistoricalAudit} from '@/lib/historical-audit';
import {canRefreshHourlyAppointments} from '@/lib/report-actions';
it.each([
 'Act as a senior B2B creative strategist. Analyze all available source materials including call transcripts. Develop at least 10 complete video scripts.',
 'Do not analyze every available call. Write our founder a video script.',
 'Analyze all available source materials, including calls, for a creative strategy.',
])('keeps writing and general research out of the batch dialog: %s',q=>expect(isHistoricalAudit(q)).toBe(false));
it('preserves actual historical A–H analyses',()=>expect(isHistoricalAudit('Analyze every eligible call in batches. Write Reports A–H.')).toBe(true));
it('shows CRM refresh for an hourly appointment report, not creative duration',()=>{
 expect(canRefreshHourlyAppointments('Show appointments from the last 2 hours')).toBe(true);
 expect(canRefreshHourlyAppointments('Write 10 video scripts of 3 minutes based on not-closed meetings')).toBe(false);
 expect(canRefreshHourlyAppointments('Share Pharmacy calls in November 2026')).toBe(false);
});
