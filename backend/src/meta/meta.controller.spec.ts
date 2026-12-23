import { PERMISSION_KEYS } from '../common/permissions';
import { MetaController } from './meta.controller';

describe('MetaController', () => {
  const c = new MetaController({} as never);

  it('returns every permission, grouped by module, with an Arabic name', () => {
    const { modules } = c.permissions();
    const all = modules.flatMap((m) => m.permissions);
    expect(all.map((p) => p.key).sort()).toEqual([...PERMISSION_KEYS].sort());
    expect(all.every((p) => p.nameAr.length > 0 && p.nameEn.length > 0)).toBe(true);
    expect(modules.every((m) => m.labelAr.length > 0 && m.labelEn.length > 0)).toBe(true);
  });

  it('returns enums with Arabic labels and audit event labels', () => {
    const { enums, auditEvents } = c.enums();
    expect(enums.RollStatus).toContainEqual({ value: 'AVAILABLE', labelAr: 'متاح', labelEn: 'Available' });
    expect(auditEvents.some((e) => e.value === 'auth.login')).toBe(true);
  });
});
