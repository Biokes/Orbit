const crypto = require('node:crypto');
const { z } = require('zod');

const giftPassInputSchema = z.object({
  code: z.string().trim().min(3).max(64),
  plan_id: z.string().trim().min(1).max(128),
  plan_name: z.string().trim().min(1).max(255),
  months: z.coerce.number().int().min(1).max(120),
  amount: z.coerce.number().min(0),
  claim_url: z.string().trim().min(1),
  state: z.enum(['unclaimed', 'claimed', 'expired']).default('unclaimed'),
});

const createGiftPassesSchema = z.object({
  passes: z.array(giftPassInputSchema).min(1).max(100),
});

const updateGiftPassSchema = z.object({
  state: z.enum(['unclaimed', 'claimed', 'expired']),
  claimed_at: z.string().datetime().nullable().optional(),
  claimed_by: z.string().trim().max(255).nullable().optional(),
});

function registerGiftPassRoutes(app, getSupabase, authenticateMerchant) {
  app.get('/gift-passes', authenticateMerchant, async (req, res) => {
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Supabase client not initialized' });
    try {
      const { data, error } = await supabase
        .from('gift_passes')
        .select('*')
        .eq('merchant_id', req.merchant.id)
        .order('created_at', { ascending: false });
      if (error) throw error;
      res.json({ passes: data || [] });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/gift-passes', authenticateMerchant, async (req, res) => {
    const parsed = createGiftPassesSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0].message });
    }
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Supabase client not initialized' });

    const rows = parsed.data.passes.map((pass) => ({
      id: crypto.randomUUID(),
      ...pass,
      merchant_id: req.merchant.id,
    }));

    try {
      const { data, error } = await supabase
        .from('gift_passes')
        .insert(rows)
        .select();
      if (error) throw error;
      res.status(201).json({ passes: data || [] });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.patch('/gift-passes/:id', authenticateMerchant, async (req, res) => {
    const id = String(req.params.id || '').trim();
    if (!id) return res.status(400).json({ error: 'Gift pass ID is required' });
    const parsed = updateGiftPassSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0].message });
    }
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Supabase client not initialized' });
    try {
      const { data, error } = await supabase
        .from('gift_passes')
        .update(parsed.data)
        .eq('id', id)
        .eq('merchant_id', req.merchant.id)
        .select();
      if (error) throw error;
      if (!data || data.length === 0) {
        return res.status(404).json({ error: 'Gift pass not found' });
      }
      res.json({ pass: data[0] });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.delete('/gift-passes/:id', authenticateMerchant, async (req, res) => {
    const id = String(req.params.id || '').trim();
    if (!id) return res.status(400).json({ error: 'Gift pass ID is required' });
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Supabase client not initialized' });
    try {
      const { data, error } = await supabase
        .from('gift_passes')
        .delete()
        .eq('id', id)
        .eq('merchant_id', req.merchant.id)
        .select();
      if (error) throw error;
      if (!data || data.length === 0) {
        return res.status(404).json({ error: 'Gift pass not found' });
      }
      res.json({ deleted: true, id });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });
}

module.exports = { registerGiftPassRoutes };
