// Airtable access for the "Upwork Profile Ops" base, Invitations table. Field IDs (not names)
// are used so renaming columns in Airtable doesn't break the extension.

const AIRTABLE = {
  baseId: 'app3gHwFFznGHly1n',
  invitesTable: 'tblZHV4ysKQswz7IZ',
  profilesTable: 'tbl4vwC8vpN27uiFa',
  profileNameField: 'fldX4JoaFM7EqmJ8p',
  invites: {
    jobTitle: 'fldrY2zWBVIBoBh1m',
    dateReceived: 'fldLCYx1RkaHdHuPC',
    profiles: 'fldGYuiotvOuX2bE1',
    jobLink: 'fldGqkKxjNbOsBZcW',
    comment: 'fldg5sGOtyEVijwMB',
    receivedAt: 'fldJ9ZBL2Jy8Cy8a5',
    acceptedAt: 'fldTGBcBY0S4mEYg1',
    country: 'fldCPagpjwWtO1PED',
    budgetType: 'fldW8kWMTOBV5OWne',
    hourlyMin: 'fld4SfK7Bk8Tui47f',
    hourlyMax: 'fldZIjRSE2GvPMgze',
    fixedPrice: 'fldbSUka0aqsccqF4',
    experience: 'fld1YeWsf2q1WYrYy',
    projectLength: 'fld0Z6DaLJEzvHSb1',
    clientRating: 'fldO9qHNXZ88Z7NCC',
    paymentVerified: 'fld13LOcCfJ9Tr1vj',
    phoneVerified: 'fldLumBV3uxsbXBAq',
    totalSpent: 'fld4oMDlEFuCnduDA',
    category: 'fldwzCBq7kOimEBPV',
    memberSince: 'fldRdtBrZatR6JYCp',
    skills: 'fldMl7BfbREDVDkSn',
  },
  // Client columns. If one gets deleted in Airtable, the invitation is still logged without it.
  invitesOptional: {
    jobsPosted: 'fldgfD2iXJl2ojnvi',  // Client jobs posted (number)
    hires: 'fldzSST6YhamvVbKT',       // Client hires (number)
    hireRate: 'fldHxfbHuHS8le2ei',    // Client hire rate (Upwork) (percent: 0.78 = 78%)
    description: 'fldpmEgFu58uyRqyH', // Job description (long text)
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
        // typecast lets Airtable add new select options (country, skills…) on the fly.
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

async function findExistingInvite(token, jobUrl) {
  const q = new URLSearchParams({
    filterByFormula: `{${AIRTABLE.invites.jobLink}}='${escapeFormula(jobUrl)}'`,
    maxRecords: '1',
    returnFieldsByFieldId: 'true',
  });
  const body = await airtableFetch(token, `${AIRTABLE.invitesTable}?${q}`);
  return body.records[0] || null;
}

async function createInvite(token, invite) {
  const f = AIRTABLE.invites;
  const fields = {
    [f.jobTitle]: invite.title,
    [f.jobLink]: invite.jobUrl,
    [f.profiles]: invite.profileIds,
    [f.dateReceived]: invite.dateReceived,
  };
  const set = (id, v) => { if (v !== '' && v != null && !(typeof v === 'number' && !Number.isFinite(v))) fields[id] = v; };
  set(f.receivedAt, invite.receivedAt);
  set(f.acceptedAt, invite.acceptedAt);
  set(f.country, invite.country);
  set(f.budgetType, invite.budgetType);
  set(f.hourlyMin, invite.hourlyMin);
  set(f.hourlyMax, invite.hourlyMax);
  set(f.fixedPrice, invite.fixedPrice);
  set(f.experience, invite.experience);
  set(f.projectLength, invite.projectLength);
  set(f.clientRating, invite.clientRating);
  set(f.totalSpent, invite.totalSpent);
  set(f.category, invite.category);
  set(f.memberSince, invite.memberSince);
  set(f.comment, invite.comment);
  if (invite.skills?.length) fields[f.skills] = invite.skills;
  fields[f.paymentVerified] = !!invite.paymentVerified;
  fields[f.phoneVerified] = !!invite.phoneVerified;

  const o = AIRTABLE.invitesOptional;
  set(o.jobsPosted, invite.jobsPosted);
  set(o.hires, invite.hires);
  set(o.hireRate, Number.isFinite(invite.hireRate) ? invite.hireRate / 100 : NaN);
  set(o.description, invite.description);

  return createRecord(token, AIRTABLE.invitesTable, fields, Object.values(o));
}

function recordUrl(recordId) {
  return `https://airtable.com/${AIRTABLE.baseId}/${AIRTABLE.invitesTable}/${recordId}`;
}
