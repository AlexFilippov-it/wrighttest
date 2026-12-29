import cron from 'node-cron';

// node-cron expands ranges before validating the individual field. Bound the
// expression and numeric literals before giving it to that parser. Calendar
// fields are at most 59; the larger ceiling preserves harmless step syntax.
export function isBoundedCron(expression: string): boolean {
  if (typeof expression !== 'string' || expression.length > 256 || !expression.trim()) return false;
  if (!expression.match(/^[-a-zA-Z0-9*/?,#LW\s]+$/)) return false;
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5 && fields.length !== 6) return false;
  if ([...expression.matchAll(/\d+/g)].some(match => match[0].length > 3 || Number(match[0]) > 366)) return false;
  try { return cron.validate(expression); } catch { return false; }
}
