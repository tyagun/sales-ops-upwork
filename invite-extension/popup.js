const $ = (id) => document.getElementById(id);
let scraped = null;
let profiles = [];
let settings = {};

const COUNTRIES = ['United States', 'United Kingdom', 'Canada', 'Australia', 'Germany', 'Netherlands', 'France', 'Switzerland',
  'Sweden', 'Denmark', 'Norway', 'Ireland', 'Spain', 'Italy', 'Israel', 'United Arab Emirates', 'Saudi Arabia', 'Singapore',
  'India', 'Thailand', 'New Zealand', 'Other'];
const CATEGORIES = ['Full Stack Development', 'Front-End Development', 'Back-End Development', 'Ecommerce Website Development',
  'Mobile App Development', 'AI Integration', 'Machine Learning', 'UX/UI Design', 'Web Design', 'Manual Testing',
  'Systems Administration', 'Recruiting & Talent Sourcing', 'Data Visualization', 'SEO'];

function showStatus(html, kind = '') {
  const el = $('status');
  el.className = `status ${kind}`;
  el.innerHTML = html;
  el.hidden = false;
}

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const norm = (s) => (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z ]/g, ' ').trim();

// ---- Kyiv time. The Airtable date-time fields display in Europe/Kiev, so the form works in Kyiv time
// no matter which time zone this computer is set to.
const KYIV = 'Europe/Kiev';
function kyivParts(ts) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: KYIV, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(ts));
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  return p;
}
function nowKyivLocal() {
  const p = kyivParts(Date.now());
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
// 'YYYY-MM-DDTHH:mm' meant as Kyiv wall-clock time -> UTC ISO string.
function kyivToISO(local) {
  if (!local) return '';
  const [d, t] = local.split('T');
  const [y, mo, da] = d.split('-').map(Number);
  const [h, mi] = t.split(':').map(Number);
  const wall = Date.UTC(y, mo - 1, da, h, mi);
  const offsetAt = (ts) => {
    const p = kyivParts(ts);
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(ts / 60000) * 60000;
  };
  let ts = wall - offsetAt(wall);
  ts = wall - offsetAt(ts); // re-check around DST changes
  return new Date(ts).toISOString();
}

// "John Smith" -> profile "John S." ; falls back to a unique first-name match.
function matchProfile(upworkName) {
  const alias = settings.aliases?.[upworkName];
  if (alias && profiles.some((p) => p.id === alias)) return alias;
  const [first, ...rest] = norm(upworkName).split(/\s+/);
  const lastInitial = (rest.at(-1) || '')[0];
  const parsed = profiles.map((p) => {
    const [pf, ...pr] = norm(p.name).split(/\s+/);
    return { id: p.id, first: pf, initial: (pr.at(-1) || '')[0] };
  });
  const exact = parsed.find((p) => p.first === first && p.initial === lastInitial);
  if (exact) return exact.id;
  const byFirst = parsed.filter((p) => p.first === first);
  return byFirst.length === 1 ? byFirst[0].id : null;
}

async function scrapeTab(tabId) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ['parser.js'] });
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: async () => {
      try { return { ok: true, data: await globalThis.UpworkInviteParser.scrapeCurrentTab() }; }
      catch (e) { return { ok: false, error: e.message }; }
    },
  });
  if (!result?.ok) throw new Error(result?.error || 'Could not read the page.');
  return result.data;
}

function syncBudgetFields() {
  const t = $('budgetType').value;
  $('hourlyMinWrap').hidden = $('hourlyMaxWrap').hidden = t === 'Fixed price';
  $('fixedWrap').hidden = t !== 'Fixed price';
}

function fillForm() {
  $('countries').append(...COUNTRIES.map((c) => new Option(c)));
  $('categories').append(...CATEGORIES.map((c) => new Option(c)));

  $('title').value = scraped.title;
  $('jobUrl').value = scraped.jobUrl;
  $('country').value = countryName(scraped.country);
  $('category').value = scraped.category || '';
  $('budgetType').value = scraped.budgetType || '';
  $('hourlyMin').value = scraped.hourlyMin ?? '';
  $('hourlyMax').value = scraped.hourlyMax ?? '';
  $('fixedPrice').value = scraped.fixedPrice ?? '';
  $('experience').value = scraped.experience || '';
  $('projectLength').value = scraped.projectLength || '';
  $('clientRating').value = scraped.clientRating ?? '';
  $('totalSpent').value = scraped.totalSpent ?? '';
  $('memberSince').value = scraped.memberSince || '';
  $('paymentVerified').checked = !!scraped.paymentVerified;
  $('phoneVerified').checked = !!scraped.phoneVerified;
  $('skills').value = scraped.skills.join(', ');
  $('jobsPosted').value = scraped.jobsPosted ?? '';
  $('hires').value = scraped.hires ?? '';
  $('hireRate').value = scraped.hireRate ?? '';
  $('description').value = scraped.description || '';
  $('acceptedAt').value = nowKyivLocal();
  syncBudgetFields();

  // Profiles: pre-tick only when the page names one (e.g. an earlier proposal notice); otherwise pick by hand.
  const preTicked = new Set(scraped.proposalNames.map(matchProfile).filter(Boolean));
  $('profiles').append(...profiles.map((p) => {
    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.value = p.id;
    box.checked = preTicked.has(p.id);
    label.append(box, p.name);
    return label;
  }));
  $('profileHint').textContent = preTicked.size ? `Pre-selected from the page: ${scraped.proposalNames.join(', ')}` : '';

  $('form').hidden = false;
  checkDuplicate();
}

async function checkDuplicate() {
  try {
    const existing = await findExistingInvite(settings.token, $('jobUrl').value.trim());
    if (existing) {
      showStatus(`This job is already logged as an invitation. <a href="${recordUrl(existing.id)}" target="_blank">Open in Airtable</a>`, 'warn');
    }
  } catch { /* non-blocking */ }
}

async function init() {
  $('open-options').addEventListener('click', (e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); });
  settings = await chrome.storage.local.get(['token']);
  if (!settings.token) {
    showStatus('Add your Airtable token in <a href="#" id="go-settings">Settings</a> first.', 'error');
    $('go-settings').addEventListener('click', (e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); });
    return;
  }
  settings.aliases = (await chrome.storage.local.get('aliases')).aliases;

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url?.startsWith('https://www.upwork.com/')) {
    showStatus('Open the Upwork job page of the invitation, then click the extension again.', 'error');
    return;
  }

  showStatus('Reading the job…');
  try {
    [scraped, profiles] = await Promise.all([scrapeTab(tab.id), listProfiles(settings.token)]);
  } catch (e) {
    showStatus(escapeHtml(e.message), 'error');
    return;
  }
  $('status').hidden = true;
  fillForm();
}

$('budgetType').addEventListener('change', syncBudgetFields);
$('jobUrl').addEventListener('change', checkDuplicate);

const numOrNaN = (id) => ($(id).value === '' ? NaN : Number($(id).value));
const kyivDay = (iso) => {
  const p = kyivParts(Date.parse(iso));
  return `${p.year}-${p.month}-${p.day}`;
};

$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const profileIds = [...$('profiles').querySelectorAll('input:checked')].map((b) => b.value);
  if (!profileIds.length) {
    showStatus('Tick at least one profile that got the invite.', 'error');
    return;
  }

  const btn = $('submit');
  btn.disabled = true;
  btn.textContent = 'Sending…';

  const receivedAt = kyivToISO($('receivedAt').value);
  const acceptedAt = kyivToISO($('acceptedAt').value);
  const fixed = $('budgetType').value === 'Fixed price';
  const invite = {
    title: $('title').value.trim(),
    jobUrl: $('jobUrl').value.trim(),
    profileIds,
    receivedAt,
    acceptedAt,
    // Date received normally comes from Received at; fall back to the accepted day when it is blank.
    dateReceived: kyivDay(receivedAt || acceptedAt || new Date().toISOString()),
    country: countryName($('country').value),
    category: $('category').value.trim(),
    budgetType: $('budgetType').value,
    hourlyMin: fixed ? NaN : numOrNaN('hourlyMin'),
    hourlyMax: fixed ? NaN : numOrNaN('hourlyMax'),
    fixedPrice: fixed ? numOrNaN('fixedPrice') : NaN,
    experience: $('experience').value,
    projectLength: $('projectLength').value,
    clientRating: numOrNaN('clientRating'),
    totalSpent: numOrNaN('totalSpent'),
    memberSince: $('memberSince').value,
    paymentVerified: $('paymentVerified').checked,
    phoneVerified: $('phoneVerified').checked,
    skills: $('skills').value.split(',').map((s) => s.trim()).filter(Boolean),
    comment: $('comment').value.trim(),
    jobsPosted: numOrNaN('jobsPosted'),
    hires: numOrNaN('hires'),
    hireRate: numOrNaN('hireRate'),
    description: $('description').value.trim(),
  };

  try {
    const existing = await findExistingInvite(settings.token, invite.jobUrl);
    if (existing) {
      showStatus(`Already logged. <a href="${recordUrl(existing.id)}" target="_blank">Open in Airtable</a>`, 'warn');
      return;
    }
    const { records, skipped } = await createInvite(settings.token, invite);
    const note = skipped.length
      ? `<br><small>Not saved, column missing in Airtable: ${skipped.map(escapeHtml).join(', ')}</small>`
      : '';
    showStatus(`Logged ✓ <a href="${recordUrl(records[0].id)}" target="_blank">Open in Airtable</a>${note}`, skipped.length ? 'warn' : 'ok');
    $('form').hidden = true;
  } catch (err) {
    showStatus(escapeHtml(err.message), 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Send to Airtable';
  }
});

init();
