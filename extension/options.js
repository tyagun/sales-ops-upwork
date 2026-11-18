const $ = (id) => document.getElementById(id);

chrome.storage.local.get(['token', 'reporterName']).then(({ token, reporterName }) => {
  $('token').value = token || '';
  $('reporterName').value = reporterName || '';
});

$('save').addEventListener('click', async () => {
  await chrome.storage.local.set({
    token: $('token').value.trim(),
    reporterName: $('reporterName').value.trim(),
  });
  $('msg').textContent = 'Saved ✓';
  setTimeout(() => ($('msg').textContent = ''), 2000);
});

$('clearAliases').addEventListener('click', async (e) => {
  e.preventDefault();
  await chrome.storage.local.remove('aliases');
  $('msg').textContent = 'Profile matches reset';
});
