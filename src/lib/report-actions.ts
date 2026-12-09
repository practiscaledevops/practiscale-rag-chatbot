/** A script's meeting examples and video duration are not an hourly CRM report. */
export function canRefreshHourlyAppointments(question:string):boolean {
 return !/\b(write|draft|rewrite|scripts?|vsl|copywriting|creative strategist|video)\b/i.test(question)
  && /\b(appointments?|meetings?|show[ -]?ups?|no[ -]?shows?|activity)\b/i.test(question)
  && /\b(hours?|minutes?)\b|\b\d{1,2}:\d{2}\b/i.test(question);
}
