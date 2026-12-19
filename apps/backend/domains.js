const crypto = require('node:crypto');
const { z } = require('zod');

const HOSTNAME_REGEX =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

function normalizeHostname(raw) {
  return String(raw || '').trim().toLowerCase();
}

function isValidHostname(raw) {
  return HOSTNAME_REGEX.test(normalizeHostname(raw));
}

const createDomainSchema = z.object({
  domain: z
    .string()
    .trim()
    .min(1, 'Domain is required')
    .transform((v) => v.toLowerCase())
    .refine((v) => HOSTNAME_REGEX.test(v), 'Invalid hostname format (expected e.g. pay.example.com)'),
});

function registerDomainRoutes(app, getSupabase, authenticateMerchant) {
  app.get('/domains', authenticateMerchant, async (req, res) => {
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Supabase client not initialized' });
    try {
      const { data, error } = await supabase
        .from('merchant_domains')
        .select('*')
        .eq('merchant_id', req.merchant.id)
        .order('created_at', { ascending: false });
      if (error) throw error;
      res.json({ domains: data || [] });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/domains', authenticateMerchant, async (req, res) => {
    const parsed = createDomainSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0].message });
    }
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Supabase client not initialized' });

    const domain = parsed.data.domain;
    try {
      const { data: existing, error: lookupError } = await supabase
        .from('merchant_domains')
        .select('id')
        .eq('merchant_id', req.merchant.id)
        .eq('domain', domain);
      if (lookupError) throw lookupError;
      if (Array.isArray(existing) && existing.length > 0) {
        return res.status(409).json({ error: 'Domain is already registered for this merchant' });
      }

      const token = crypto.randomBytes(16).toString('hex');
      const { data, error } = await supabase
        .from('merchant_domains')
        .insert([
          {
            merchant_id: req.merchant.id,
            domain,
            verification_status: 'pending_dns',
            verification_token: token,
            cname_target: 'cname.orbit.app',
            vanity_slugs: [],
          },
        ])
        .select()
        .single();
      if (error) {
        if (error.code === '23505') {
          return res.status(409).json({ error: 'Domain is already registered for this merchant' });
        }
        throw error;
      }
      res.status(201).json({ domain: data });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.delete('/domains/:id', authenticateMerchant, async (req, res) => {
    const id = String(req.params.id || '').trim();
    if (!id) return res.status(400).json({ error: 'Domain ID is required' });
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Supabase client not initialized' });
    try {
      const { data, error } = await supabase
        .from('merchant_domains')
        .delete()
        .eq('id', id)
        .eq('merchant_id', req.merchant.id)
        .select();
      if (error) throw error;
      if (!data || data.length === 0) {
        return res.status(404).json({ error: 'Domain not found' });
      }
      res.json({ deleted: true, id });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });
}

module.exports = { registerDomainRoutes, normalizeHostname, isValidHostname };
