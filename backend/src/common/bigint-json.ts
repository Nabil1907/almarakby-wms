// BigInt ids (audit_log, stock_movements) must survive JSON.stringify: serialize as strings.
declare global {
  interface BigInt {
    toJSON(): string;
  }
}
if (!('toJSON' in BigInt.prototype)) {
  Object.defineProperty(BigInt.prototype, 'toJSON', {
    value: function toJSON(this: bigint) {
      return this.toString();
    },
    configurable: true,
  });
}
export {};
