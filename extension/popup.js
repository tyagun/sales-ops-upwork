const $ = (id) => document.getElementById(id);
let scraped = null;
let profiles = [];
let settings = {};
let existing = null; // the Airtable record when this proposal is already logged

function showStatus(html, kind = '') {
  const el = $('status');
  el.className = `status ${kind}`;
  el.innerHTML = html;
  el.hidden = false;
}

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const norm = (s) => (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z ]/g, ' ').trim();

// "John Smith" -> profile "John S." ; falls back to a unique first-name match.
function matchProfile(upworkName) {
  if (!upworkName) return null;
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

function selectedProposal() {
  const id = $('proposal').value;
  return scraped.proposals.find((p) => p.id === id) || null;
}

function applyProposal() {
  const p = selectedProposal();
  $('proposalUrl').hidden = !!p;
  if (p) $('proposalUrl').value = p.url;
  const matched = matchProfile(p?.name);
  $('profile').value = matched || '';
  $('profileHint').textContent = p?.name
    ? matched ? `From page: ${p.name}` : `"${p.name}" not matched — pick once, it's remembered`
    : '';
  checkDuplicate();
}

// An already-logged proposal isn't logged twice: sending then fills only its empty fields.
function setExisting(record) {
  existing = record;
  $('submit').textContent = record ? 'Fill empty fields in Airtable' : 'Send to Airtable';
  if (record) {
    showStatus(`This proposal is already logged. <a href="${recordUrl(record.id)}" target="_blank">Open in Airtable</a><br>`
      + '<small>Sending fills only the fields that are still empty there. Nothing typed in Airtable is changed.</small>', 'warn');
  } else {
    $('status').hidden = true;
  }
}

async function checkDuplicate() {
  const proposalUrl = $('proposalUrl').value.trim();
  if (!proposalUrl) return setExisting(null);
  try {
    setExisting(await findExistingBid(settings.token, { proposalUrl }));
  } catch { /* non-blocking */ }
}

function syncBudgetFields() {
  const fixed = $('budgetType').value === 'Fixed price';
  $('hourlyMinWrap').hidden = $('hourlyMaxWrap').hidden = $('ourRateWrap').hidden = fixed;
  $('fixedPriceWrap').hidden = $('ourBidWrap').hidden = !fixed;
}

async function scrapeTab(tabId) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ['parser.js'] });
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: async () => {
      try { return { ok: true, data: await globalThis.UpworkBidParser.scrapeCurrentTab() }; }
      catch (e) { return { ok: false, error: e.message }; }
    },
  });
  if (!result?.ok) throw new Error(result?.error || 'Could not read the page.');
  return result.data;
}

function fillForm() {
  $('title').value = scraped.title;
  $('jobUrl').value = scraped.jobUrl;
  $('connects').value = scraped.connects ?? '';
  $('category').value = scraped.category || '';
  $('skills').value = scraped.skills.join(', ');
  $('budgetType').value = scraped.budgetType || '';
  $('hourlyMin').value = scraped.hourlyMin ?? '';
  $('hourlyMax').value = scraped.hourlyMax ?? '';
  $('fixedPrice').value = scraped.fixedPrice ?? '';
  $('ourRate').value = scraped.ourRate ?? '';
  $('ourBid').value = scraped.ourBid ?? '';
  $('boostConnects').value = scraped.boostConnects ?? '';
  $('experience').value = scraped.experience || '';
  $('country').value = countryName(scraped.country);
  $('totalSpent').value = scraped.totalSpent ?? '';
  $('ourTermsHint').textContent = scraped.ourRate == null && scraped.ourBid == null
    ? 'The job page doesn\'t show your proposal\'s rate or boost. Type them, or leave empty.'
    : '';
  syncBudgetFields();
  $('jobsPosted').value = scraped.jobsPosted ?? '';
  $('hires').value = scraped.hires ?? '';
  $('hireRate').value = scraped.hireRate ?? '';
  $('memberSince').value = scraped.memberSince || '';
  $('paymentVerified').checked = !!scraped.paymentVerified;
  $('phoneVerified').checked = !!scraped.phoneVerified;
  $('description').value = scraped.description || '';
  const d = new Date();
  $('dateSent').value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  $('profile').append(...profiles.map((p) => new Option(p.name, p.id)));

  const sel = $('proposal');
  for (const p of scraped.proposals) sel.append(new Option(p.name ? `${p.name} — ${p.id}` : p.id, p.id));
  sel.append(new Option('Other (paste link)', ''));
  sel.hidden = scraped.proposals.length === 0;
  sel.value = scraped.selectedProposalId || scraped.proposals[0]?.id || '';
  applyProposal();

  if (!scraped.proposals.length) {
    showStatus('No submitted proposal found on this job page. Apply first, or paste the proposal link.', 'warn');
  }
  $('form').hidden = false;
}

async function init() {
  $('open-options').addEventListener('click', (e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); });
  settings = await chrome.storage.local.get(['token', 'reporterName', 'aliases']);
  if (!settings.token || !settings.reporterName) {
    showStatus('Add your Airtable token and your name in <a href="#" id="go-settings">Settings</a> first.', 'error');
    $('go-settings').addEventListener('click', (e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); });
    return;
  }

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url?.startsWith('https://www.upwork.com/')) {
    showStatus('Open an Upwork job page, then click the extension again.', 'error');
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

const numOrNaN = (id) => ($(id).value === '' ? NaN : Number($(id).value));
const labels = (ids) => ids.map((id) => escapeHtml(fieldLabel(id))).join(', ');
const missingColumnsNote = (skipped) => (skipped.length
  ? `<br><small>Not saved, column missing in Airtable: ${labels(skipped)}</small>`
  : '');

$('proposal').addEventListener('change', applyProposal);
$('proposalUrl').addEventListener('change', checkDuplicate);
$('budgetType').addEventListener('change', syncBudgetFields);

$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('submit');
  btn.disabled = true;
  btn.textContent = 'Sending…';

  const proposal = selectedProposal();
  const profileId = $('profile').value;
  const fixed = $('budgetType').value === 'Fixed price';
  const bid = {
    title: $('title').value.trim(),
    jobUrl: $('jobUrl').value.trim(),
    proposalUrl: $('proposalUrl').value.trim(),
    profileId,
    connects: numOrNaN('connects'),
    category: $('category').value.trim(),
    skills: $('skills').value.split(',').map((s) => s.trim()).filter(Boolean),
    dateSent: $('dateSent').value,
    comments: $('comments').value.trim(),
    reportedBy: settings.reporterName,
    jobsPosted: numOrNaN('jobsPosted'),
    hires: numOrNaN('hires'),
    hireRate: numOrNaN('hireRate'),
    memberSince: $('memberSince').value,
    paymentVerified: $('paymentVerified').checked,
    phoneVerified: $('phoneVerified').checked,
    description: $('description').value.trim(),
    // Only the side that matches the budget type is sent, so a record never holds both.
    budgetType: $('budgetType').value,
    hourlyMin: fixed ? NaN : numOrNaN('hourlyMin'),
    hourlyMax: fixed ? NaN : numOrNaN('hourlyMax'),
    fixedPrice: fixed ? numOrNaN('fixedPrice') : NaN,
    ourRate: fixed ? NaN : numOrNaN('ourRate'),
    ourBid: fixed ? numOrNaN('ourBid') : NaN,
    boostConnects: numOrNaN('boostConnects'),
    totalSpent: numOrNaN('totalSpent'),
    experience: $('experience').value,
    country: countryName($('country').value),
  };

  try {
    // Checked again right before writing: someone may have logged or edited it meanwhile.
    const record = bid.proposalUrl ? await findExistingBid(settings.token, { proposalUrl: bid.proposalUrl }) : null;
    if (record) {
      const { filled, skipped } = await fillEmptyBidFields(settings.token, record, bid);
      const link = `<a href="${recordUrl(record.id)}" target="_blank">Open in Airtable</a>`;
      showStatus(filled.length
        ? `Filled ${filled.length} empty field${filled.length === 1 ? '' : 's'} ✓ ${link}<br><small>${labels(filled)}</small>${missingColumnsNote(skipped)}`
        : `Nothing to fill: every field is already set in Airtable. ${link}${missingColumnsNote(skipped)}`, skipped.length ? 'warn' : 'ok');
      $('form').hidden = true;
      return;
    }
    const { records, skipped } = await createBid(settings.token, bid);

    // Remember manual profile picks for names that didn't auto-match.
    if (proposal?.name && profileId && matchProfile(proposal.name) !== profileId) {
      const aliases = { ...(settings.aliases || {}), [proposal.name]: profileId };
      await chrome.storage.local.set({ aliases });
      settings.aliases = aliases;
    }
    showStatus(`Logged ✓ <a href="${recordUrl(records[0].id)}" target="_blank">Open in Airtable</a>${missingColumnsNote(skipped)}`, skipped.length ? 'warn' : 'ok');
    $('form').hidden = true;
  } catch (err) {
    showStatus(escapeHtml(err.message), 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = existing ? 'Fill empty fields in Airtable' : 'Send to Airtable';
  }
});

init();
