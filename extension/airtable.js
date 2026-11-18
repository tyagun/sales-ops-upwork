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
  },
};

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

// Creates one record. If Airtable rejects an optional column as unknown (not created yet),
// drops it and retries, so the rest is still logged. Returns { records, skipped }.
async function createRecord(token, table, fields, optionalNames) {
  const skipped = [];
  for (;;) {
    try {
      const body = await airtableFetch(token, table, {
        method: 'POST',
        // typecast lets Airtable add new select options (skills, category…) on the fly.
        body: JSON.stringify({ records: [{ fields }], typecast: true }),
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

async function createBid(token, bid) {
  const f = AIRTABLE.bids;
  const fields = {
    [f.jobTitle]: bid.title,
    [f.dateSent]: bid.dateSent,
    [f.jobLink]: bid.jobUrl,
    [f.skills]: bid.skills,
    [f.reportedBy]: bid.reportedBy,
  };
  if (bid.proposalUrl) fields[f.proposalLink] = bid.proposalUrl;
  if (bid.profileId) fields[f.profile] = [bid.profileId];
  if (Number.isFinite(bid.connects)) fields[f.connects] = bid.connects;
  if (bid.category) fields[f.category] = bid.category;
  if (bid.comments) fields[f.comments] = bid.comments;

  const o = AIRTABLE.bidsOptional;
  if (hasValue(bid.jobsPosted)) fields[o.jobsPosted] = bid.jobsPosted;
  if (hasValue(bid.hires)) fields[o.hires] = bid.hires;
  if (hasValue(bid.hireRate)) fields[o.hireRate] = bid.hireRate / 100;
  if (bid.memberSince) fields[o.memberSince] = bid.memberSince;
  if (bid.description) fields[o.description] = bid.description;
  fields[o.paymentVerified] = !!bid.paymentVerified;
  fields[o.phoneVerified] = !!bid.phoneVerified;

  return createRecord(token, AIRTABLE.bidsTable, fields, Object.values(o));
}

function recordUrl(recordId) {
  return `https://airtable.com/${AIRTABLE.baseId}/${AIRTABLE.bidsTable}/${recordId}`;
}
