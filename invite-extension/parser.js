// Runs inside the Upwork tab (injected by the popup). Reads job + client data from a job page.
// Exposes globalThis.UpworkInviteParser so the popup can call it via chrome.scripting.

(() => {
  const JOB_ID_RE = /~0[0-9a-z]{10,}/i;

  // Upwork embeds its state as Nuxt "devalue" JSON: a flat array where objects
  // and arrays hold indexes into that same array instead of values.
  function readNuxtData(doc) {
    const el = doc.getElementById('__NUXT_DATA__');
    if (!el) return null;
    let arr;
    try { arr = JSON.parse(el.textContent); } catch { return null; }
    if (!Array.isArray(arr)) return null;

    const WRAPPERS = new Set(['Reactive', 'ShallowReactive', 'Ref', 'ShallowRef', 'EmptyRef', 'EmptyShallowRef']);
    const cache = new Map();
    const get = (i, depth = 0) => {
      if (typeof i !== 'number' || i < 0 || depth > 12) return undefined;
      if (cache.has(i)) return cache.get(i);
      const v = arr[i];
      let out = v;
      if (Array.isArray(v)) {
        if (typeof v[0] === 'string' && WRAPPERS.has(v[0])) out = get(v[1], depth + 1);
        else if (typeof v[0] === 'string' && v.length === 2 && /^[A-Z]/.test(v[0])) out = undefined;
        else out = v.map((x) => get(x, depth + 1));
      } else if (v && typeof v === 'object') {
        out = {};
        for (const [k, idx] of Object.entries(v)) out[k] = get(idx, depth + 1);
      }
      cache.set(i, out);
      return out;
    };
    const find = (...keys) => {
      for (let i = 0; i < arr.length; i++) {
        const v = arr[i];
        if (v && typeof v === 'object' && !Array.isArray(v) && keys.every((k) => k in v)) return get(i);
      }
      return undefined;
    };
    return { find };
  }

  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const pad = (n) => String(n).padStart(2, '0');

  // "$4.8K" -> 4800, "$1.2M" -> 1200000, "$350" -> 350
  function parseMoney(text) {
    const m = clean(text).match(/\$\s*([\d,]*\.?\d+)\s*([KkMm])?/);
    if (!m) return null;
    const n = Number(m[1].replace(/,/g, ''));
    const mult = { k: 1e3, m: 1e6 }[(m[2] || '').toLowerCase()] || 1;
    return Math.round(n * mult);
  }

  function parseMemberSince(text) {
    const m = clean(text).match(/Member since\s+([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})/i);
    if (!m) return '';
    const d = new Date(`${m[1]} ${m[2]}, ${m[3]} 12:00:00`);
    return isNaN(d) ? '' : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  // Star rating shown as a filled-width bar; the exact number is also in a tooltip when present.
  function readRating(doc) {
    const box = doc.querySelector('[data-testid="buyer-rating"]');
    if (!box) return null;
    const m = clean(box.textContent).match(/(\d\.\d+)\s*(?:of|\/)\s*5/i);
    if (m) return Number(m[1]);
    const fg = box.querySelector('.air3-rating-foreground');
    const bg = box.querySelector('.air3-rating-background');
    const fgW = parseFloat(fg?.style.width);
    const bgW = bg?.getBoundingClientRect().width;
    if (fgW && bgW) return Math.round((fgW / bgW) * 5 * 100) / 100;
    return null;
  }

  const num = (s) => (s == null ? null : Number(String(s).replace(/,/g, '')));

  // "45 jobs posted" / "78% hire rate, 2 open jobs" / "40 hires, 5 active". Any of them may be missing.
  function readHiringStats(doc, aboutText, buyer) {
    const postingText = clean(doc.querySelector('[data-qa="client-job-posting-stats"]')?.textContent) || aboutText;
    const hiresText = clean(doc.querySelector('[data-qa="client-hires"]')?.textContent) || aboutText;
    let jobsPosted = num(postingText.match(/([\d,]+)\s*jobs?\s+posted/i)?.[1]);
    let hireRate = num(postingText.match(/(\d{1,3})\s*%\s*hire\s+rate/i)?.[1]);
    let hires = num(hiresText.match(/([\d,]+)\s*hires?\b(?!\s*rate)/i)?.[1]);

    // Embedded-data fallback.
    const posted = buyer?.jobs?.postedCount;
    const withHires = buyer?.stats?.totalJobsWithHires;
    if (jobsPosted == null && typeof posted === 'number') jobsPosted = posted;
    if (hires == null && typeof buyer?.stats?.totalAssignments === 'number') hires = buyer.stats.totalAssignments;
    if (hireRate == null && typeof withHires === 'number' && posted > 0) hireRate = Math.round((withHires / posted) * 100);
    return { jobsPosted, hires, hireRate };
  }

  // Full description text with line breaks kept (innerText only reads the rendered page).
  function readDescription(doc, job) {
    const box = doc.querySelector('[data-test="Description"]');
    const el = box?.querySelector('.multiline-text') || box;
    let text = el?.innerText || el?.textContent || '';
    if (el === box) text = text.replace(/^\s*Summary\s*/, ''); // drop the "Summary" heading
    text = text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    return text || String(job?.description || '').trim();
  }

  const TIER = { 1: 'Entry level', 2: 'Intermediate', 3: 'Expert' };

  function parseJobDocument(doc, jobUrl) {
    const urlJobId = (jobUrl.match(JOB_ID_RE) || [])[0];
    let nuxt = readNuxtData(doc);
    let job = nuxt?.find('ciphertext', 'title', 'category', 'description');
    // Embedded data reflects the first page loaded in the tab; after in-app
    // navigation it may describe a different job, so ignore it then.
    if (job && urlJobId && job.ciphertext !== urlJobId) nuxt = job = null;
    const skillsData = nuxt?.find('occupation', 'ontologySkills');
    const buyer = nuxt?.find('isPaymentMethodVerified', 'stats', 'location');

    const title =
      clean(doc.querySelector('.job-details-card h4 span, .job-details-content h4')?.textContent) ||
      clean(job?.title) ||
      clean(doc.title.replace(/ - [^-]+$/, ''));

    let skills = [...doc.querySelectorAll('.skills-list a, .skills-list .air3-badge')]
      .map((a) => clean(a.textContent))
      .filter(Boolean);
    if (!skills.length && skillsData) {
      const groups = [...(skillsData.ontologySkills || []), ...(skillsData.additionalSkills || [])];
      skills = groups.flatMap((g) => (g?.children?.length ? g.children : [g])).map((s) => clean(s?.prefLabel || s?.name));
    }
    skills = [...new Set(skills.filter(Boolean))];

    const category = clean(skillsData?.occupation?.prefLabel);

    // ---- Budget. Embedded: type 1 = fixed price, 2 = hourly.
    let budgetType = job?.type === 1 ? 'Fixed price' : job?.type === 2 ? 'Hourly' : '';
    let hourlyMin = job?.extendedBudgetInfo?.hourlyBudgetMin ?? null;
    let hourlyMax = job?.extendedBudgetInfo?.hourlyBudgetMax ?? null;
    let fixedPrice = budgetType === 'Fixed price' && job?.budget?.amount > 0 ? job.budget.amount : null;

    // Visible "features" list fallback ("$25.00 - $50.00 Hourly" / "$1,500.00 Fixed-price").
    const features = clean([...doc.querySelectorAll('[data-cy="clock-hourly"], [data-cy="fixed-price"]')]
      .map((i) => i.closest('li, div')?.parentElement?.textContent || '').join(' '));
    if (!budgetType) {
      if (/Fixed-price/i.test(features)) budgetType = 'Fixed price';
      else if (/Hourly/i.test(features)) budgetType = 'Hourly';
    }
    if (budgetType === 'Hourly' && hourlyMin == null) {
      const m = features.match(/\$\s*([\d,.]+)\s*-\s*\$\s*([\d,.]+)/);
      if (m) { hourlyMin = Number(m[1].replace(/,/g, '')); hourlyMax = Number(m[2].replace(/,/g, '')); }
    }
    if (budgetType === 'Fixed price' && fixedPrice == null) {
      const m = features.match(/Fixed-price\s*\$\s*([\d,.]+)/i);
      if (m) fixedPrice = Number(m[1].replace(/,/g, ''));
    }

    // ---- About the client (visible sidebar first, embedded data as fallback).
    const aboutText = clean(doc.querySelector('[data-test="about-client-container"]')?.textContent);
    const spendText = doc.querySelector('[data-qa="client-spend"]')?.textContent;
    const totalSpent = parseMoney(spendText) ?? (buyer?.stats?.totalCharges?.amount != null ? Math.round(buyer.stats.totalCharges.amount) : null);
    const country = clean(doc.querySelector('[data-qa="client-location"] strong')?.textContent) || clean(buyer?.location?.country);
    const memberSince =
      parseMemberSince(doc.querySelector('[data-qa="client-contract-date"]')?.textContent) ||
      (buyer?.company?.contractDate ? buyer.company.contractDate.slice(0, 10) : '');

    const proposals = [];
    for (const a of doc.querySelectorAll('a[href*="/nx/proposals/"]')) {
      const text = clean(a.textContent);
      if (text && !/proposal|view/i.test(text) && !proposals.includes(text)) proposals.push(text);
    }

    const jobId = urlJobId || job?.ciphertext || '';
    return {
      title,
      jobUrl: jobId ? `https://www.upwork.com/jobs/${jobId}` : jobUrl,
      skills,
      category,
      budgetType,
      // 0 means the client didn't specify a rate/budget: leave it empty (shown as n/a).
      hourlyMin: hourlyMin || null,
      hourlyMax: hourlyMax || null,
      fixedPrice: fixedPrice || null,
      experience: TIER[job?.contractorTier] || '',
      projectLength: clean(job?.engagementDuration?.label),
      country,
      clientRating: readRating(doc) ?? (typeof buyer?.stats?.score === 'number' && buyer.stats.score > 0 ? buyer.stats.score : null),
      totalSpent,
      memberSince,
      paymentVerified: /Payment method verified/i.test(aboutText) || buyer?.isPaymentMethodVerified === true,
      phoneVerified: /Phone number verified/i.test(aboutText),
      ...readHiringStats(doc, aboutText, buyer),
      description: readDescription(doc, job),
      proposalNames: proposals,
    };
  }

  // Read-only: inspects the already-loaded tab, sends no requests and doesn't touch the page.
  async function scrapeCurrentTab() {
    if (!JOB_ID_RE.test(location.href)) throw new Error('Open an Upwork job page first.');
    return parseJobDocument(document, location.href);
  }

  globalThis.UpworkInviteParser = { parseJobDocument, scrapeCurrentTab };
})();
