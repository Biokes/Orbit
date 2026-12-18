const { sendServerError } = require('./server-error');
const { z } = require('zod');

const exportQuery = z.object({
  year: z.coerce.number().int().min(2000).max(3000),
  format: z.enum(['json', 'csv']).default('json'),
});

const taxProfileSchema = z.object({
  businessLegalName: z.string().trim().min(1).max(255),
  registeredEntityAddress: z.string().trim().min(1).max(500),
  city: z.string().trim().max(128).optional().default(''),
  stateProvince: z.string().trim().max(128).optional().default(''),
  postalCode: z.string().trim().max(32).optional().default(''),
  country: z.string().trim().min(2).max(8).transform((v) => v.toUpperCase()),
  taxId: z.string().trim().min(1).max(128),
  vatNumber: z.string().trim().max(128).optional().default(''),
});

const contractorTaxSchema = z.object({
  walletAddress: z.string().trim().min(1).max(128),
  legalName: z.string().trim().min(1).max(255),
  country: z.string().trim().min(2).max(8).transform((v) => v.toUpperCase()),
  taxId: z.string().trim().max(128).optional().default(''),
  taxForm: z.enum(['W-9', 'W-8BEN', 'pending']).default('pending'),
  withholdingExempt: z.boolean().default(false),
  submittedAt: z.string().datetime().nullable().optional(),
  notes: z.string().trim().max(500).optional(),
});

function maskTaxId(value) {
  const clean = String(value || '').trim();
  if (!clean) return '';
  if (clean.length <= 4) return '*'.repeat(clean.length);
  return `${'*'.repeat(clean.length - 4)}${clean.slice(-4)}`;
}

function serializeTaxProfile(row) {
  if (!row) return null;
  return {
    businessLegalName: row.business_legal_name,
    registeredEntityAddress: row.registered_entity_address,
    city: row.city || '',
    stateProvince: row.state_province || '',
    postalCode: row.postal_code || '',
    country: row.country,
    taxId: maskTaxId(row.tax_id),
    vatNumber: row.vat_number ? maskTaxId(row.vat_number) : '',
    updatedAt: row.updated_at,
  };
}

function serializeContractorRecord(row) {
  return {
    walletAddress: row.wallet_address,
    legalName: row.legal_name,
    country: row.country,
    taxId: maskTaxId(row.tax_id),
    taxForm: row.tax_form,
    withholdingExempt: Boolean(row.withholding_exempt),
    submittedAt: row.submitted_at || null,
    notes: row.notes || undefined,
  };
}

function registerComplianceRoutes(app, getSupabase, authenticateMerchant) {
  app.get('/compliance/tax-export', authenticateMerchant, async (req, res) => {
    const parsed = exportQuery.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Supabase client not initialized' });
    try {
      const start = `${parsed.data.year}-01-01T00:00:00.000Z`;
      const end = `${parsed.data.year + 1}-01-01T00:00:00.000Z`;
      const { data, error } = await supabase
        .from('tax_transactions')
        .select('*')
        .eq('merchant_id', req.merchant.id)
        .gte('created_at', start)
        .lt('created_at', end)
        .order('created_at', { ascending: true });
      if (error) throw error;
      if (parsed.data.format === 'csv') {
        const rows = data || [];
        const columns = ['recipient_wallet', 'amount', 'currency', 'tax_type', 'created_at'];
        const csv = [
          columns.join(','),
          ...rows.map((row) => columns.map((key) => JSON.stringify(row[key] ?? '')).join(',')),
        ].join('\n');
        res.type('text/csv').attachment(`orbit-tax-${parsed.data.year}.csv`).send(csv);
      } else {
        res.json({ year: parsed.data.year, records: data || [] });
      }
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/compliance/tax-profile', authenticateMerchant, async (req, res) => {
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Supabase client not initialized' });
    try {
      const { data, error } = await supabase
        .from('merchant_tax_profiles')
        .select('*')
        .eq('merchant_id', req.merchant.id)
        .maybeSingle();
      if (error) throw error;
      res.json({ profile: serializeTaxProfile(data) });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.put('/compliance/tax-profile', authenticateMerchant, async (req, res) => {
    const parsed = taxProfileSchema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Supabase client not initialized' });
    const p = parsed.data;
    try {
      const { data, error } = await supabase
        .from('merchant_tax_profiles')
        .upsert(
          {
            merchant_id: req.merchant.id,
            business_legal_name: p.businessLegalName,
            registered_entity_address: p.registeredEntityAddress,
            city: p.city || null,
            state_province: p.stateProvince || null,
            postal_code: p.postalCode || null,
            country: p.country,
            tax_id: p.taxId,
            vat_number: p.vatNumber || null,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'merchant_id' }
        )
        .select()
        .single();
      if (error) throw error;
      res.json({ profile: serializeTaxProfile(data) });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/compliance/contractors', authenticateMerchant, async (req, res) => {
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Supabase client not initialized' });
    try {
      const { data, error } = await supabase
        .from('contractor_tax_records')
        .select('*')
        .eq('merchant_id', req.merchant.id)
        .order('updated_at', { ascending: false });
      if (error) throw error;
      res.json({ contractors: (data || []).map(serializeContractorRecord) });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.put('/compliance/contractors', authenticateMerchant, async (req, res) => {
    const parsed = contractorTaxSchema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const supabase = getSupabase();
    if (!supabase) return res.status(500).json({ error: 'Supabase client not initialized' });
    const c = parsed.data;
    const submittedAt =
      c.taxForm !== 'pending' && !c.submittedAt ? new Date().toISOString() : c.submittedAt || null;
    try {
      const { data, error } = await supabase
        .from('contractor_tax_records')
        .upsert(
          {
            merchant_id: req.merchant.id,
            wallet_address: c.walletAddress,
            legal_name: c.legalName,
            country: c.country,
            tax_id: c.taxId || '',
            tax_form: c.taxForm,
            withholding_exempt: c.withholdingExempt,
            submitted_at: submittedAt,
            notes: c.notes || null,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'merchant_id,wallet_address' }
        )
        .select()
        .single();
      if (error) throw error;
      res.json({ contractor: serializeContractorRecord(data) });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });
}

module.exports = { registerComplianceRoutes, maskTaxId };
