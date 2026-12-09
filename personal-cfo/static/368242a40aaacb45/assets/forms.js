function payloadFor(form) {
  const payload = {};
  for (const collection of form.querySelectorAll('.collection')) {
    const key = collection.dataset.collection;
    payload[key] = [];
    collection.querySelectorAll('.rows > .entry').forEach((row, index) => {
      for (const field of row.querySelectorAll('[name]')) {
        field.name = field.name.replace(/^([^.]+)\.[^.]+\./, '$1.' + index + '.');
      }
    });
  }
  for (const field of form.querySelectorAll('[name]')) {
    if (field.disabled || (field.type === 'checkbox' && !field.checked)) continue;
    const parts = field.name.split('.');
    let cursor = payload;
    for (const part of parts.slice(0, -1)) cursor = cursor[part] ??= {};
    cursor[parts.at(-1)] = field.value === '' ? null : field.dataset.type === 'number' ? field.valueAsNumber : field.value;
  }
  return payload;
}

function updateAcquisition(form) {
  const target = form.querySelector('[data-decision-acquisition]');
  if (target) target.hidden = form.elements.type.value !== 'acquire';
}

function postJson(url, data, signal) {
  return fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data), signal
  });
}

export function bindJsonForms(root, { sendJson = postJson, home = '/' } = {}) {
  for (const form of root.querySelectorAll('form[data-json]')) {
    const status = form.querySelector('[data-form-status]');
    const preview = root.querySelector('[data-decision-preview]');
    let debounce;
    let request;

    function schedulePreview() {
      updateAcquisition(form);
      if (!form.dataset.preview || !preview) return;
      clearTimeout(debounce);
      request?.abort();
      debounce = setTimeout(async () => {
        request = new AbortController();
        preview.setAttribute('aria-busy', 'true');
        try {
          const response = await sendJson(form.dataset.preview, payloadFor(form), request.signal);
          if (response.status === 401) { window.location.assign(home); return; }
          if (!response.ok) {
            preview.textContent = 'Comparison could not refresh. Your entries are still here.';
            return;
          }
          preview.innerHTML = await response.text();
        } catch (error) {
          if (error.name !== 'AbortError') preview.textContent = 'Comparison could not refresh. Your entries are still here.';
        } finally {
          preview.removeAttribute('aria-busy');
        }
      }, 300);
    }

    updateAcquisition(form);
    form.addEventListener('input', schedulePreview);
    form.addEventListener('change', schedulePreview);
    form.addEventListener('click', event => {
      const action = event.target.closest('button');
      if (!action) return;
      const collection = action.closest('.collection');
      if (action.matches('[data-add]')) {
        const rows = collection.querySelector('.rows');
        const row = collection.querySelector('template').content.cloneNode(true);
        rows.append(row);
        rows.lastElementChild.querySelector('input:not([type=hidden]), select')?.focus();
      }
      if (action.matches('[data-remove]')) {
        action.closest('.entry').remove();
        collection.querySelector('[data-add]').focus();
      }
      if (action.dataset.review) {
        const row = action.closest('.entry');
        const show = text => { row.querySelector('[data-review-status]').textContent = text; };
        const handling = row.querySelector('[name$=".review"]');
        const classification = row.querySelector('[name$=".classification"]');
        const kind = row.querySelector('[name$=".evidence.kind"]');
        const source = row.querySelector('[name$=".evidence.source"]');
        const asOf = row.querySelector('[name$=".evidence.asOf"]');
        if (action.dataset.review === 'excluded') {
          handling.value = 'excluded';
          show('Marked for exclusion. Save inputs to update the forecast.');
          return;
        }
        if (classification.value === 'card-payment') {
          handling.value = 'excluded';
          show('Card payments are excluded to count each purchase once.');
          return;
        }
        if (classification.value === 'escrow-duplicate' && (handling.value !== 'keep' || !row.querySelector('[name$=".note"]').value.trim())) {
          show('Remove the duplicate or select Keep both and enter a note.');
          return;
        }
        if (action.dataset.review === 'confirm' && (!source.value.trim() || !asOf.value)) {
          show('Enter a source and date before confirming.');
          return;
        }
        if (classification.value !== 'escrow-duplicate') handling.value = 'included';
        kind.value = action.dataset.review === 'confirm' && classification.value !== 'escrow-duplicate' ? 'actual' : 'estimate';
        const confirm = row.querySelector('[name$=".evidence.reconfirm"]');
        if (confirm) confirm.checked = kind.value === 'actual';
        show(kind.value === 'actual' ? 'Ready to save as owner-confirmed.' : 'Ready to save as an estimate.');
      }
    });

    form.addEventListener('submit', async event => {
      event.preventDefault();
      clearTimeout(debounce);
      request?.abort();
      const submit = form.querySelector('button:not([type=button])');
      submit.disabled = true;
      status.textContent = 'Saving…';
      try {
        const response = await sendJson(form.action, payloadFor(form));
        if (response.redirected) {
          const next = new URL(response.url);
          const guide = new URLSearchParams(location.search).get('guide');
          if (guide) next.searchParams.set('guide', guide);
          window.location.assign(next.href);
          return;
        }
        if (response.status === 401) { window.location.assign(home); return; }
        status.textContent = (await response.json()).message ?? 'Could not save. Your entries are still here.';
      } catch {
        status.textContent = 'Could not save. Your entries are still here.';
      } finally {
        submit.disabled = false;
      }
    });
  }
}

if (typeof document !== 'undefined' && document.querySelector('script[data-bind-cfo-forms]')) {
  bindJsonForms(document);
}
