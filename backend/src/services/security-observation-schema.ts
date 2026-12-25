import { z } from 'zod';

const count = z.number().int().min(0).max(1000);
const status = z.number().int().min(100).max(599);
const cookieSummary = z.strictObject({
  count, secureCount: count, httpOnlyCount: count, sameSiteStrictCount: count,
  sameSiteLaxCount: count, sameSiteNoneCount: count, sameSiteUnspecifiedCount: count,
  sameSiteNoneWithoutSecureCount: count.optional(),
}).refine(value =>
  value.secureCount <= value.count && value.httpOnlyCount <= value.count &&
  value.sameSiteStrictCount + value.sameSiteLaxCount + value.sameSiteNoneCount + value.sameSiteUnspecifiedCount === value.count &&
  (value.sameSiteNoneWithoutSecureCount ?? 0) <= value.sameSiteNoneCount);
export const tlsProtocols = ['TLSv1','TLSv1.1','TLSv1.2','TLSv1.3','SSLv2','SSLv3','unknown'] as const;
const isoDate = z.iso.datetime().max(40);
const tlsSummary = z.strictObject({
  validFrom: isoDate.optional(), validTo: isoDate.optional(),
  trusted: z.boolean().optional(), protocol: z.enum(tlsProtocols).optional(),
}).refine(value =>
  (value.validFrom === undefined || Number.isFinite(Date.parse(value.validFrom))) &&
  (value.validTo === undefined || Number.isFinite(Date.parse(value.validTo))) &&
  (value.validFrom === undefined || value.validTo === undefined || Date.parse(value.validFrom) <= Date.parse(value.validTo)));
const cookieCountFields = ['count','secureCount','httpOnlyCount','sameSiteStrictCount','sameSiteLaxCount','sameSiteNoneCount','sameSiteUnspecifiedCount'] as const;
export const securityObservationSchema = z.strictObject({
  status: status.optional(),
  scheme: z.enum(['http','https']),
  contentType: z.enum(['html','json','text','other']).optional(),
  headers: z.strictObject({
    hsts: z.boolean().optional(), contentSecurityPolicy: z.boolean().optional(), xContentTypeOptions: z.boolean().optional(),
    xFrameOptions: z.boolean().optional(), referrerPolicy: z.boolean().optional(),
    accessControlAllowOrigin: z.enum(['absent','wildcard','specific']).optional(),
    accessControlAllowCredentials: z.boolean().optional(),
  }).optional(),
  cookies: cookieSummary.optional(),
  sessionCookies: cookieSummary.optional(),
  tls: tlsSummary.optional(),
  contract: z.strictObject({ expectedStatus: status.optional(), passed: z.boolean() }).optional(),
  jsonContract: z.strictObject({ count, passedCount: count }).refine(value=>value.passedCount<=value.count).optional(),
}).refine(value => !value.tls || value.scheme === 'https')
  .refine(value => !value.sessionCookies || Boolean(value.cookies && value.sessionCookies.count > 0 &&
    cookieCountFields.every(field => value.sessionCookies![field] <= value.cookies![field]) &&
    (value.cookies.sameSiteNoneWithoutSecureCount === undefined || value.sessionCookies.sameSiteNoneWithoutSecureCount === undefined ||
      value.sessionCookies.sameSiteNoneWithoutSecureCount <= value.cookies.sameSiteNoneWithoutSecureCount)));
export type SecurityObservationMetadata = z.infer<typeof securityObservationSchema>;
