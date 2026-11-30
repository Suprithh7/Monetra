// @ts-check
/**
 * Monetra Money Utilities
 * All amounts are stored as BigInt representing minor units (cents, etc.)
 * Precision defaults to 2 decimal places (hundredths).
 */

/** @typedef {import('pg').Pool} Pool */

/**
 * Converts a decimal string (e.g. "10.50") to BigInt minor units (e.g. 1050n).
 * @param {string} amountStr
 * @param {number} [precision=2]
 * @returns {bigint}
 */
export function toMinorUnits(amountStr, precision = 2) {
  const [integral, fractional = ''] = amountStr.split('.');
  const paddedFractional = fractional.padEnd(precision, '0').slice(0, precision);
  return BigInt(integral + paddedFractional);
}

/**
 * Converts BigInt minor units back to a decimal string (e.g. 1050n -> "10.50").
 * @param {bigint} amountMinor
 * @param {number} [precision=2]
 * @returns {string}
 */
export function fromMinorUnits(amountMinor, precision = 2) {
  const s = amountMinor.toString();
  const negative = s.startsWith('-');
  const abs = negative ? s.slice(1) : s;
  const padded = abs.padStart(precision + 1, '0');
  const integral = padded.slice(0, -precision);
  const fractional = padded.slice(-precision);
  return (negative ? '-' : '') + integral + '.' + fractional;
}

/**
 * Parses a money value from various sources into { major: bigint, minor: bigint, currency: string }.
 * Accepts: string "10.50", BigInt minor units, or object {major, minor}.
 * @param {string|bigint|{major: bigint, minor: bigint, currency: string}} input
 * @param {number} [precision=2]
 * @returns {{major: bigint, minor: bigint, currency: string}}
 */
export function parseMoney(input, precision = 2) {
  if (typeof input === 'object' && input !== null) {
    const { major, minor, currency = 'USD' } = input;
    return { major: BigInt(major), minor: BigInt(minor), currency };
  }
  if (typeof input === 'bigint') {
    return { major: 0, minor: input, currency: 'USD' };
  }
  if (typeof input === 'string') {
    const minor = toMinorUnits(input, precision);
    const major = minor / BigInt(precision === 2 ? 100 : 10 ** precision);
    const adjMinor = minor % BigInt(precision === 2 ? 100 : 10 ** precision);
    return { major, minor: adjMinor, currency: 'USD' };
  }
  throw new TypeError(`Unsupported money input type: ${typeof input}`);
}

/**
 * Formats a money object into a decimal string.
 * @param {{major: bigint, minor: bigint, currency: string}} money
 * @param {number} [precision=2]
 * @returns {string}
 */
export function formatMoney(money, precision = 2) {
  const { minor, currency } = money;
  return fromMinorUnits(minor, precision) + ' ' + currency;
}

/**
 * Adds two money values (in minor units). Returns result in minor units.
 * @param {bigint|{major: bigint, minor: bigint}} a
 * @param {bigint|{major: bigint, minor: bigint}} b
 * @returns {bigint} total minor units
 */
export function safeAdd(a, b) {
  const { minor: aMinor } = parseMoney(a);
  const { minor: bMinor } = parseMoney(b);
  return aMinor + bMinor;
}

/**
 * Subtracts two money values (in minor units). Returns result in minor units.
 * @param {bigint|{major: bigint, minor: bigint}} a
 * @param {bigint|{major: bigint, minor: bigint}} b
 * @returns {bigint} result minor units
 * @throws {Error} if result would be negative and allow_negative is not considered (caller checks)
 */
export function safeSubtract(a, b) {
  const { minor: aMinor } = parseMoney(a);
  const { minor: bMinor } = parseMoney(b);
  const result = aMinor - bMinor;
  // We do not throw here; the ledger allows negative if allow_negative=true.
  // The caller (transfer) checks allow_negative before calling.
  return result;
}
