import { describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createRequire } from 'node:module';
import { createFakeSupabase } from './fakeSupabase.js';

const require = createRequire(import.meta.url);
const { registerGiftPassRoutes } = require('../gift-passes.js');

function buildApp(supabase, { authed = true, merchantId = 'merch-1' } = {}) {
  const app = express();
  app.use(express.json());
  const authenticateMerchant = (req, res, next) => {
    if (!authed) return res.status(401).json({ error: 'Unauthorized' });
    req.merchant = { id: merchantId };
    next();
  };
  registerGiftPassRoutes(app, () => supabase, authenticateMerchant);
  return app;
}

describe('gift-passes routes (#408)', () => {
  it('rejects unauthenticated requests with 401', async () => {
    const app = buildApp(createFakeSupabase({ gift_passes: [] }), { authed: false });
    const res = await request(app).get('/gift-passes');
    expect(res.status).toBe(401);
  });

  it('creates, lists, updates, and deletes merchant-scoped gift passes', async () => {
    const supabase = createFakeSupabase({ gift_passes: [] });
    const app1 = buildApp(supabase, { merchantId: 'merch-1' });
    const app2 = buildApp(supabase, { merchantId: 'merch-2' });

    const createRes = await request(app1)
      .post('/gift-passes')
      .send({
        passes: [
          {
            code: 'GIFT-ABC123',
            plan_id: 'plan_pro',
            plan_name: 'Pro Plan',
            months: 3,
            amount: 45,
            claim_url: 'https://orbit.app/claim/GIFT-ABC123',
            state: 'unclaimed',
          },
        ],
      });
    expect(createRes.status).toBe(201);
    const passId = createRes.body.passes[0].id;

    const list1 = await request(app1).get('/gift-passes');
    expect(list1.status).toBe(200);
    expect(list1.body.passes).toHaveLength(1);

    const list2 = await request(app2).get('/gift-passes');
    expect(list2.status).toBe(200);
    expect(list2.body.passes).toHaveLength(0);

    const patchRes = await request(app1)
      .patch(`/gift-passes/${passId}`)
      .send({ state: 'claimed', claimed_by: 'GABC123' });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.pass.state).toBe('claimed');

    const delOther = await request(app2).delete(`/gift-passes/${passId}`);
    expect(delOther.status).toBe(404);

    const delOwn = await request(app1).delete(`/gift-passes/${passId}`);
    expect(delOwn.status).toBe(200);
    expect(delOwn.body.deleted).toBe(true);
  });
});
