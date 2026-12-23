import { SetMetadata } from '@nestjs/common';
import type { PermissionKey } from './permissions';
import type { AppRequest } from './request-context';

export const IS_PUBLIC = 'wms:public';
export const IS_AUTHENTICATED = 'wms:authenticated';
export const IS_SUPER_ADMIN_ONLY = 'wms:super-admin-only';
export const ALLOW_PASSWORD_CHANGE = 'wms:allow-password-change';
export const REQUIRE_PERMISSION = 'wms:require-permission';

/** No authentication at all (login, refresh, health). */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Any logged-in user, no specific permission key (e.g. /me, /meta/*). */
export const Authenticated = () => SetMetadata(IS_AUTHENTICATED, true);

/** Only users with isSuperAdmin = true. */
export const SuperAdminOnly = () => SetMetadata(IS_SUPER_ADMIN_ONLY, true);

/** Reachable while mustChangePassword is true (/me, /me/password). */
export const AllowWhenPasswordChangeRequired = () => SetMetadata(ALLOW_PASSWORD_CHANGE, true);

export interface ScopeRequirement {
  factoryId?: string | null;
  warehouseId?: string | null;
}

export interface RequirePermissionOptions {
  /** Resolves the factory / warehouse the action applies to. Without it, any scope will do. */
  scope?: (req: AppRequest) => ScopeRequirement | undefined | Promise<ScopeRequirement | undefined>;
  /** Further keys the user must also hold (e.g. export.excel on top of audit.view). */
  and?: PermissionKey[];
}

export interface PermissionRequirement extends RequirePermissionOptions {
  key: PermissionKey;
}

export const RequirePermission = (key: PermissionKey, options: RequirePermissionOptions = {}) =>
  SetMetadata(REQUIRE_PERMISSION, { key, ...options } satisfies PermissionRequirement);

export const PRICE_FIELDS = Symbol('wms:price-fields');

/**
 * Marks a response DTO property as a price / cost. PriceMaskInterceptor strips it unless the
 * user holds `prices.view` in the object's scope. DTOs must be class instances.
 */
export function PriceField(): PropertyDecorator {
  return (target, propertyKey) => {
    const ctor = (target as { constructor: object }).constructor;
    const existing: string[] = Reflect.getMetadata(PRICE_FIELDS, ctor) ?? [];
    Reflect.defineMetadata(PRICE_FIELDS, [...existing, String(propertyKey)], ctor);
  };
}

/** Price and cost columns, as they are named on database records. */
export const RAW_PRICE_COLUMNS = [
  'unitCostEgp',
  'unitPrice',
  'unitPricePurchaseUnit',
  'lineTotal',
  'totalEgp',
  'exchangeRate',
  'shippingEgp',
  'customsEgp',
  'landedPerUnitEgp',
] as const;
export const MASK_RAW_PRICES = Symbol('wms:mask-raw-prices');

/**
 * For controllers that return database records as they are (no response DTO): PriceMaskInterceptor
 * strips RAW_PRICE_COLUMNS from every plain object unless the user holds `prices.view` in the scope
 * of the object, or of the record it sits in.
 */
export const MaskRawPrices = () => SetMetadata(MASK_RAW_PRICES, true);

export const NOT_A_PRICE = Symbol('wms:not-a-price');

/**
 * Marks a property that LOOKS like a price/cost/value/rate/amount by name but isn't one, so the
 * Sprint 4 "every price field is masked" test (common/price-field-coverage.spec.ts) does not fail
 * on it. Always pair with a comment explaining why it is not a price.
 */
export function NotAPrice(): PropertyDecorator {
  return (target, propertyKey) => {
    const ctor = (target as { constructor: object }).constructor;
    const existing: string[] = Reflect.getMetadata(NOT_A_PRICE, ctor) ?? [];
    Reflect.defineMetadata(NOT_A_PRICE, [...existing, String(propertyKey)], ctor);
  };
}
