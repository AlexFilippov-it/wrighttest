import type { TFunction } from 'i18next';
import type { SecurityRule } from './security-catalog';

// The server owns rule IDs and semantics. Known IDs have deterministic UI
// wording in both locales; a newer server rule safely falls back to its text.
export function localizeSecurityRule(rule: SecurityRule, t: TFunction): SecurityRule {
  return {
    ...rule,
    title: t(`security.rules.${rule.id}.title`, { defaultValue: rule.title }),
    description: t(`security.rules.${rule.id}.description`, { defaultValue: rule.description }),
    remediation: t(`security.rules.${rule.id}.remediation`, { defaultValue: rule.remediation })
  };
}
