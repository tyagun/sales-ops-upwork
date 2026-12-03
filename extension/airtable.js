// Airtable access for the "Upwork Profile Ops" base. Field IDs (not names) are used
// so renaming columns in Airtable doesn't break the extension.

const AIRTABLE = {
  baseId: 'app3gHwFFznGHly1n',
  bidsTable: 'tblXUri0Ou5bYixPz',
  profilesTable: 'tbl4vwC8vpN27uiFa',
  profileNameField: 'fldX4JoaFM7EqmJ8p',
  bids: {
    jobTitle: 'fldSRnE0Vqn4aqZkA',
    dateSent: 'fldmZtH6aFNaOZU9l',
    profile: 'fldkcIEErOB4T22mz',
    jobLink: 'fldr52gEke8BQbAF2',
    proposalLink: 'fldRSvPFcN9ZgDc9K',
    connects: 'fldcra9h4r3dLLXet',
    category: 'fld6467LC075kigJd',
    skills: 'fld8tm9WwWnKs5q0I',
    comments: 'fldiPN7W6wZGj7tZx',
    reportedBy: 'fldZzNpuWYadcw7KP',
  },
  // Client columns. If one gets deleted in Airtable, the bid is still logged without it.
  bidsOptional: {
    jobsPosted: 'fldL5IMoMkoeENwox',      // Client jobs posted (number)
    hires: 'fldS4bXjMWTDnC7Pk',           // Client hires (number)
    hireRate: 'fldaFd4wghLovtSxj',        // Client hire rate (Upwork) (percent: 0.78 = 78%)
    memberSince: 'fld1hAsIx3yvdFXvj',     // Member since (date)
    paymentVerified: 'fldNB7E0kCVZKnFK3', // Payment verified (checkbox)
    phoneVerified: 'fldCgSoVjtjS2VSlJ',   // Phone verified (checkbox)
    description: 'fldpIhirvEQZ70lUt',     // Job description (long text)
    // Budget and price. Hourly jobs fill the hourly fields, fixed-price jobs the fixed ones.
    budgetType: 'fldiVBocnTDw8CyTo',      // Budget type (single select: "Hourly" / "Fixed price")
    hourlyMin: 'fldaoaJDRFWYYzWwh',       // Hourly min (currency, $/hr; a one-rate post goes here)
    hourlyMax: 'fldCNkAQaXD2e9INW',       // Hourly max (currency, $/hr; empty when the post shows one rate)
    fixedPrice: 'fldZCVG4CbhAJ5TvK',      // Fixed price (currency, $)
    ourRate: 'fldQxsWsy8Vpr6QwG',         // Our rate (currency, $/hr, hourly jobs)
    ourBid: 'fldX4WqQv97Y8ioka',          // Our bid (currency, $ total, fixed-price jobs)
    boostConnects: 'fldx7r3gIsyRhMQLh',   // Boost connects (number, on top of Connects; empty = organic)
    totalSpent: 'fldxWd244YjR4n0Lr',      // Total spent (currency, $; "$12K" = 12000, 0 = new client)
    experience: 'fld2BdZNqG5Gfg1C6',      // Experience level (single select: Entry level / Intermediate / Expert)
    country: 'fldlmRnnO9UoNhxx1',         // Country (text, full English name)
  },
};

const FIELD_LABELS = {
  jobTitle: 'Job title', dateSent: 'Date sent', profile: 'Profile', jobLink: 'Job link', proposalLink: 'Proposal link',
  connects: 'Connects', category: 'Category', skills: 'Skills', comments: 'Comments', reportedBy: 'Leadgen',
  jobsPosted: 'Client jobs posted', hires: 'Client hires', hireRate: 'Client hire rate', memberSince: 'Member since',
  paymentVerified: 'Payment verified', phoneVerified: 'Phone verified', description: 'Job description',
  budgetType: 'Budget type', hourlyMin: 'Hourly min', hourlyMax: 'Hourly max', fixedPrice: 'Fixed price',
  ourRate: 'Our rate', ourBid: 'Our bid', boostConnects: 'Boost connects', totalSpent: 'Total spent',
  experience: 'Experience level', country: 'Country',
};

// Field ID -> column name, for messages.
function fieldLabel(id) {
  for (const group of [AIRTABLE.bids, AIRTABLE.bidsOptional]) {
    const key = Object.keys(group).find((k) => group[k] === id);
    if (key) return FIELD_LABELS[key] || key;
  }
  return id;
}

async function airtableFetch(token, path, init = {}) {
  const res = await fetch(`https://api.airtable.com/v0/${AIRTABLE.baseId}/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = body?.error?.message || body?.error?.type || body?.error || res.statusText;
    const err = new Error(`Airtable ${res.status}: ${msg}`);
    err.type = body?.error?.type;
    throw err;
  }
  return body;
}

// Creates one record, or updates it when recordId is given. If Airtable rejects an optional
// column as unknown (deleted), drops it and retries, so the rest is still saved. Returns { records, skipped }.
async function writeRecord(token, table, fields, optionalNames, recordId) {
  const skipped = [];
  for (;;) {
    try {
      const body = await airtableFetch(token, table, {
        method: recordId ? 'PATCH' : 'POST',
        // typecast lets Airtable add new select options (skills, category…) on the fly.
        body: JSON.stringify({ records: [recordId ? { id: recordId, fields } : { fields }], typecast: true }),
      });
      return { ...body, skipped };
    } catch (e) {
      const name = e.type === 'UNKNOWN_FIELD_NAME' && (e.message.match(/"([^"]+)"/) || [])[1];
      if (!name || !optionalNames.includes(name) || !(name in fields)) throw e;
      delete fields[name];
      skipped.push(name);
    }
  }
}

const hasValue = (v) => v !== '' && v != null && !(typeof v === 'number' && !Number.isFinite(v));

async function listProfiles(token) {
  const out = [];
  let offset;
  do {
    const q = new URLSearchParams({ 'fields[]': AIRTABLE.profileNameField, returnFieldsByFieldId: 'true' });
    if (offset) q.set('offset', offset);
    const body = await airtableFetch(token, `${AIRTABLE.profilesTable}?${q}`);
    for (const r of body.records) {
      const name = r.fields[AIRTABLE.profileNameField];
      if (name) out.push({ id: r.id, name });
    }
    offset = body.offset;
  } while (offset);
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

const escapeFormula = (s) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

async function findExistingBid(token, { proposalUrl, jobUrl }) {
  const f = AIRTABLE.bids;
  const formula = proposalUrl
    ? `{${f.proposalLink}}='${escapeFormula(proposalUrl)}'`
    : `{${f.jobLink}}='${escapeFormula(jobUrl)}'`;
  const q = new URLSearchParams({ filterByFormula: formula, maxRecords: '1', returnFieldsByFieldId: 'true' });
  const body = await airtableFetch(token, `${AIRTABLE.bidsTable}?${q}`);
  return body.records[0] || null;
}

// Everything the form holds, keyed by field ID. Empty values are left out, so Airtable keeps
// them blank. Numbers go as numbers; the hire rate as a fraction (0.78 = 78%).
function bidFields(bid) {
  const f = AIRTABLE.bids;
  const o = AIRTABLE.bidsOptional;
  const fields = {};
  const set = (id, v) => { if (hasValue(v)) fields[id] = v; };
  set(f.jobTitle, bid.title);
  set(f.dateSent, bid.dateSent);
  set(f.jobLink, bid.jobUrl);
  set(f.proposalLink, bid.proposalUrl);
  if (bid.profileId) fields[f.profile] = [bid.profileId];
  set(f.connects, bid.connects);
  set(f.category, bid.category);
  if (bid.skills?.length) fields[f.skills] = bid.skills;
  set(f.comments, bid.comments);
  set(f.reportedBy, bid.reportedBy);

  set(o.jobsPosted, bid.jobsPosted);
  set(o.hires, bid.hires);
  set(o.hireRate, Number.isFinite(bid.hireRate) ? bid.hireRate / 100 : NaN);
  set(o.memberSince, bid.memberSince);
  set(o.description, bid.description);
  fields[o.paymentVerified] = !!bid.paymentVerified;
  fields[o.phoneVerified] = !!bid.phoneVerified;

  set(o.budgetType, bid.budgetType);
  set(o.hourlyMin, bid.hourlyMin);
  set(o.hourlyMax, bid.hourlyMax);
  set(o.fixedPrice, bid.fixedPrice);
  set(o.ourRate, bid.ourRate);
  set(o.ourBid, bid.ourBid);
  set(o.boostConnects, bid.boostConnects);
  set(o.totalSpent, bid.totalSpent); // 0 is a real value here: a new client
  set(o.experience, bid.experience);
  set(o.country, bid.country);
  return fields;
}

async function createBid(token, bid) {
  return writeRecord(token, AIRTABLE.bidsTable, bidFields(bid), Object.values(AIRTABLE.bidsOptional));
}

const isBlank = (v) => v == null || v === '' || v === false || (Array.isArray(v) && v.length === 0);

// For a bid that is already logged: writes only the fields that are still empty in Airtable,
// so anything typed there by hand is kept. Never unticks a checkbox.
// Returns { filled, skipped }: field IDs written, and those dropped as missing columns.
async function fillEmptyBidFields(token, record, bid) {
  const fields = {};
  for (const [id, v] of Object.entries(bidFields(bid))) {
    if (v !== false && isBlank(record.fields[id])) fields[id] = v;
  }
  if (!Object.keys(fields).length) return { filled: [], skipped: [] };
  // writeRecord drops missing columns from `fields`, so what is left was written.
  const { skipped } = await writeRecord(
    token, AIRTABLE.bidsTable, fields, Object.values(AIRTABLE.bidsOptional), record.id,
  );
  return { filled: Object.keys(fields), skipped };
}

function recordUrl(recordId) {
  return `https://airtable.com/${AIRTABLE.baseId}/${AIRTABLE.bidsTable}/${recordId}`;
}
