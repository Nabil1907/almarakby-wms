import { INestApplication } from '@nestjs/common';
import { createApp, http, login } from './helpers';

describe('price masking (e2e)', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = await createApp();
  });
  afterAll(() => app.close());

  it('returns the price for mohamed (prices.view)', async () => {
    const { auth } = await login(app, 'mohamed');
    const res = await http(app).get('/rbac/_demo-price').set(auth).expect(200);
    expect(res.body.unitPrice).toBe(125.5);
    expect(res.body.nested.cost).toBe(99);
  });

  it('omits every price field for gamal, even in the raw response text', async () => {
    const { auth } = await login(app, 'gamal');
    const res = await http(app).get('/rbac/_demo-price').set(auth).expect(200);
    expect(res.body.name).toBe('قماش تجريبي');
    expect(res.text).not.toContain('unitPrice');
    expect(res.text).not.toContain('cost');
    expect(res.text).not.toContain('125.5');
    expect(res.text).not.toContain('99');
  });
});
