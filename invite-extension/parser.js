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
  const positive = (n) => (typeof n === 'number' && n > 0 ? n : null);
  const dollarAmounts = (text) => [...clean(text).matchAll(/\$\s*([\d,]+(?:\.\d+)?)/g)].map((m) => num(m[1]));

  // The job's own feature list (budget, duration, experience). The client sidebar uses the same
  // markup for its stats ("$70.00 /hr avg hourly rate paid"), so its items are skipped.
  function readFeatures(doc) {
    return [...doc.querySelectorAll('ul.features > li')]
      .filter((li) => !li.closest('[data-test="about-client-container"]'))
      .map((li) => ({
        icon: li.querySelector('[data-cy]')?.getAttribute('data-cy') || '',
        value: clean((li.querySelector('strong span') || li.querySelector('strong'))?.textContent),
        label: clean(li.querySelector('.description')?.textContent),
        text: clean(li.textContent),
      }));
  }

  // Budget as the post shows it. Embedded data first (type 1 = fixed price, 2 = hourly),
  // the visible feature list as fallback. Amounts the client left out stay null.
  function readBudget(job, features) {
    let budgetType = job?.type === 1 ? 'Fixed price' : job?.type === 2 ? 'Hourly' : '';
    let hourlyMin = positive(job?.extendedBudgetInfo?.hourlyBudgetMin);
    let hourlyMax = positive(job?.extendedBudgetInfo?.hourlyBudgetMax);
    let fixedPrice = budgetType === 'Fixed price' && !job?.hideBudget ? positive(job?.budget?.amount) : null;

    const hourlyItems = features.filter((f) => /^Hourly/i.test(f.label));
    const fixedItem = features.find((f) => /^Fixed/i.test(f.label));
    if (!budgetType) budgetType = fixedItem ? 'Fixed price' : hourlyItems.length ? 'Hourly' : '';
    if (budgetType === 'Hourly' && hourlyMin == null && hourlyMax == null) {
      const amounts = hourlyItems.flatMap((f) => dollarAmounts(f.text)).filter((n) => n > 0);
      [hourlyMin = null, hourlyMax = null] = amounts;
    }
    if (budgetType === 'Fixed price' && fixedPrice == null && fixedItem) {
      fixedPrice = positive(dollarAmounts(fixedItem.text)[0]);
    }

    // One rate on the post goes into Hourly min; Hourly max stays empty.
    if (hourlyMin == null) [hourlyMin, hourlyMax] = [hourlyMax, null];
    if (hourlyMax === hourlyMin) hourlyMax = null;
    if (budgetType !== 'Hourly') hourlyMin = hourlyMax = null;
    if (budgetType !== 'Fixed price') fixedPrice = null;
    return { budgetType, hourlyMin, hourlyMax, fixedPrice };
  }

  const TIER = { 1: 'Entry level', 2: 'Intermediate', 3: 'Expert' };
  function readExperience(job, features) {
    if (TIER[job?.contractorTier]) return TIER[job.contractorTier];
    const item = features.find((f) => f.icon === 'expertise' || /Experience level/i.test(f.label));
    const m = item?.value.match(/^(Entry|Intermediate|Expert)/i);
    return m ? Object.values(TIER).find((t) => t.toLowerCase().startsWith(m[1].toLowerCase())) : '';
  }

  const LENGTHS = ['Less than 1 month', '1 to 3 months', '3 to 6 months', 'More than 6 months'];
  function readProjectLength(job, features) {
    const label = clean(job?.engagementDuration?.label);
    if (LENGTHS.includes(label)) return label;
    const item = features.find((f) => f.icon.startsWith('duration') || /^Duration|Project length/i.test(f.label));
    return LENGTHS.find((l) => item?.value.toLowerCase() === l.toLowerCase()) || label;
  }

  // Total spent as Upwork shows it ("$12K" = 12000). A client with no hires has spent nothing, so 0.
  function readTotalSpent(doc, buyer, hires) {
    const shown = parseMoney(doc.querySelector('[data-qa="client-spend"]')?.textContent);
    if (shown != null) return shown;
    const embedded = buyer?.stats?.totalCharges?.amount;
    if (typeof embedded === 'number') return Math.round(embedded);
    return hires === 0 ? 0 : null;
  }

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

    const features = readFeatures(doc);

    // ---- About the client (visible sidebar first, embedded data as fallback).
    const aboutText = clean(doc.querySelector('[data-test="about-client-container"]')?.textContent);
    const hiring = readHiringStats(doc, aboutText, buyer);
    // Shown as a full name ("United States"); the popup maps any code to the full name.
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
      ...readBudget(job, features),
      experience: readExperience(job, features),
      projectLength: readProjectLength(job, features),
      country,
      clientRating: readRating(doc) ?? (typeof buyer?.stats?.score === 'number' && buyer.stats.score > 0 ? buyer.stats.score : null),
      totalSpent: readTotalSpent(doc, buyer, hiring.hires),
      memberSince,
      paymentVerified: /Payment method verified/i.test(aboutText) || buyer?.isPaymentMethodVerified === true,
      phoneVerified: /Phone number verified/i.test(aboutText),
      ...hiring,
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
