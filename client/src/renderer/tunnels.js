/* SSH Direct + WireGuard UI, config auto-detection (drag & drop / paste / QR).
 * Loaded after app.js and uses its globals (state, t, showToast, connect, …). */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const ICON_KEY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="7.5" cy="15.5" r="4.5"/><path d="M10.7 12.3 21 2M16 7l3 3M18 5l2 2"/></svg>';
  const ICON_TERMINAL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>';
  const MAX_DROP_BYTES = 1024 * 1024;

  let sshEditingId = null;

  function listOf(kind) {
    return kind === 'ssh' ? state.sshProfiles || [] : state.wireguardProfiles || [];
  }

  function selKey(kind) {
    return kind === 'ssh' ? 'selectedSshId' : 'selectedWireguardId';
  }

  function selected(kind = state.vpnType) {
    const list = listOf(kind);
    return list.find((p) => p.id === state[selKey(kind)]) || null;
  }

  function upsert(kind, profile) {
    const key = kind === 'ssh' ? 'sshProfiles' : 'wireguardProfiles';
    if (!Array.isArray(state[key])) state[key] = [];
    const i = state[key].findIndex((x) => x.id === profile.id);
    if (i >= 0) state[key][i] = profile;
    else state[key].push(profile);
    if (!state[selKey(kind)]) state[selKey(kind)] = profile.id;
  }

  async function useType(kind) {
    if (state.vpnType !== kind) await switchVpnType(kind);
    else render();
    applyVpnType(state.vpnType); // refresh nav counter
  }

  // ---------------- lists ----------------
  function renderList(kind) {
    const container = $(kind === 'ssh' ? 'ssh-container' : 'wg-container');
    if (!container) return;
    container.innerHTML = '';
    const list = listOf(kind);
    if (!list.length) {
      container.appendChild(emptyState(t(kind === 'ssh' ? 'noSshFound' : 'noWgFound')));
      return;
    }
    const rows = list.map((p) => {
      const isSelected = p.id === state[selKey(kind)];
      const row = document.createElement('div');
      row.className = `loc-row${isSelected ? ' selected' : ''}`;
      row.setAttribute('role', 'radio');
      row.setAttribute('tabindex', '0');
      row.setAttribute('aria-checked', isSelected ? 'true' : 'false');
      const meta = kind === 'ssh'
        ? `<span class="proto-tag ssh-proto">SSH</span><span>${escapeHtml(p.username)}${p.hasPassword ? ' · ••••' : ''}</span><span>${p.udpgwPort ? `UDPGW ${escapeHtml(p.udpgwPort)}` : escapeHtml(t('sshNoUdpgw'))}</span>`
        : `<span class="proto-tag wg-proto">WG</span><span dir="ltr">${escapeHtml((p.addresses || [])[0] || '')}</span>`;
      row.innerHTML = `
        <span class="flag-wrap">${flagHtml(detectCountry(p.name))}</span>
        <span class="loc-info">
          <span class="loc-meta">${meta}</span>
          <span class="loc-name" title="${escapeHtml(p.name)}">${escapeHtml(p.name)}</span>
          <span class="loc-addr" dir="ltr">${escapeHtml(p.host)}:${escapeHtml(p.port)}</span>
        </span>
        <span class="loc-actions">
          <button type="button" class="btn-icon btn-t-edit" title="${escapeHtml(t(kind === 'ssh' ? 'editSshAccount' : 'renameProfile'))}" aria-label="${escapeHtml(t(kind === 'ssh' ? 'editSshAccount' : 'renameProfile'))}">${ICON_EDIT}</button>
          <button type="button" class="btn-icon btn-icon-danger btn-t-del" title="${escapeHtml(t('btnDelete'))}" aria-label="${escapeHtml(t('btnDelete'))}">${ICON_TRASH}</button>
        </span>
        <span class="loc-radio" aria-hidden="true">${ICON_CHECK}</span>`;
      const select = async () => {
        state[selKey(kind)] = p.id;
        await window.api.saveState({ [selKey(kind)]: p.id });
        render();
        renderActiveServer();
        if (connectionPhase === 'connected') await connect();
      };
      row.addEventListener('click', (e) => {
        if (!e.target.closest('.loc-actions')) select();
      });
      row.addEventListener('dblclick', (e) => {
        if (!e.target.closest('.loc-actions') && connectionPhase !== 'connected') connect();
      });
      row.addEventListener('keydown', (e) => {
        if (e.target === row && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          select();
        }
      });
      row.querySelector('.btn-t-edit').addEventListener('click', (e) => {
        e.stopPropagation();
        if (kind === 'ssh') openSshForm(p);
        else renameWg(p);
      });
      row.querySelector('.btn-t-del').addEventListener('click', async (e) => {
        e.stopPropagation();
        const ok = await showConfirm({ title: t('btnDelete'), message: t('confirmDeleteTunnel', { name: p.name }), okText: t('btnDelete'), danger: true });
        if (!ok) return;
        const res = await window.api.tunnelDelete({ kind, id: p.id });
        if (!res || !res.success) return showToast(t('updateError'), 'error');
        const key = kind === 'ssh' ? 'sshProfiles' : 'wireguardProfiles';
        state[key] = state[key].filter((x) => x.id !== p.id);
        state[selKey(kind)] = res.selectedId || null;
        render();
        renderActiveServer();
        applyVpnType(state.vpnType);
      });
      return row;
    });
    const section = buildSection(kind, kind === 'ssh' ? 'SSH Direct' : 'WireGuard', kind === 'ssh' ? ICON_TERMINAL : ICON_KEY, rows, false);
    const group = section.querySelector('.loc-rows');
    group.setAttribute('role', 'radiogroup');
    group.setAttribute('aria-label', kind === 'ssh' ? 'SSH' : 'WireGuard');
    container.appendChild(section);
  }

  function render() {
    renderList('ssh');
    renderList('wireguard');
  }

  /** Dashboard "selected location" card for SSH / WireGuard. */
  function renderActive() {
    const kind = state.vpnType;
    const p = selected(kind);
    const label = kind === 'ssh' ? 'SSH' : 'WireGuard';
    asProtocol.textContent = kind === 'ssh' ? 'SSH' : 'WG';
    asProtocol.className = `proto-tag ${kind === 'ssh' ? 'ssh-proto' : 'wg-proto'}`;
    asPing.textContent = 'TUN';
    asPing.className = 'ping-pill latency-none';
    const empty = t(kind === 'ssh' ? 'noSshFound' : 'noWgFound');
    asName.textContent = p ? p.name : empty;
    asAddress.textContent = p ? `${p.host}:${p.port}` : '-';
    setFlag(asFlag, p ? p.name : '');
    btnLocationCard.setAttribute('aria-label', `${t('selectedLocation')}: ${p ? p.name : empty}`);
    protocolName.textContent = kind === 'ssh' ? (p && p.udpgwPort ? 'SSH Direct · UDPGW' : 'SSH Direct') : label;
    protocolMode.textContent = t('modeTunShort');
  }

  /** connect() hook: returns the profile id to connect, or null after telling the user what is missing. */
  async function prepareConnect() {
    const kind = state.vpnType;
    const p = selected(kind) || listOf(kind)[0];
    if (!p) {
      showToast(t(kind === 'ssh' ? 'noSshFound' : 'noWgFound'), 'warning');
      switchTab('tab-servers');
      if (kind === 'ssh') openSshForm(null);
      return null;
    }
    if (kind === 'ssh' && !p.hasPassword) {
      openSshForm(p);
      return null;
    }
    // full-system tunnel → Administrator on Windows (same flow as TUN mode)
    if (!(await ensureTunPrivileges(false))) return null;
    if (state[selKey(kind)] !== p.id) {
      state[selKey(kind)] = p.id;
      window.api.saveState({ [selKey(kind)]: p.id });
    }
    return p.id;
  }

  // ---------------- SSH form ----------------
  function openSshForm(p, draft) {
    sshEditingId = p ? p.id : null;
    const d = draft || {};
    $('ssh-modal-title').textContent = t(p ? 'editSshAccount' : 'addSshAccount');
    $('ssh-name').value = p ? p.name : d.name || '';
    $('ssh-host').value = p ? p.host : d.host || '';
    $('ssh-port').value = p ? p.port : d.port || 22;
    $('ssh-udpgw').value = p ? p.udpgwPort || '' : d.udpgwPort || (draft ? '' : 7300);
    $('ssh-user').value = p ? p.username : d.username || '';
    const pass = $('ssh-pass');
    pass.value = d.password || '';
    pass.type = 'password';
    $('btn-ssh-pass-eye').setAttribute('aria-pressed', 'false');
    pass.placeholder = p && p.hasPassword ? t('ovpnPasswordUnchanged') : '';
    $('ssh-modal').classList.add('active');
    setTimeout(() => (p || d.host ? $('ssh-user') : $('ssh-host')).focus(), 30);
  }

  function closeSshForm() {
    $('ssh-modal').classList.remove('active');
    $('ssh-pass').value = '';
    sshEditingId = null;
  }

  async function saveSsh() {
    const host = $('ssh-host').value.trim();
    const port = $('ssh-port').value.trim();
    const username = $('ssh-user').value.trim();
    const password = $('ssh-pass').value;
    if (!host || !port || !username) {
      showToast(t('sshFieldsRequired'), 'warning');
      (!host ? $('ssh-host') : !port ? $('ssh-port') : $('ssh-user')).focus();
      return;
    }
    if (!sshEditingId && !password) {
      showToast(t('sshPasswordRequired'), 'warning');
      $('ssh-pass').focus();
      return;
    }
    const payload = { id: sshEditingId || undefined, name: $('ssh-name').value.trim(), host, port, udpgwPort: $('ssh-udpgw').value.trim(), username, password };
    const btn = $('btn-ssh-save');
    btn.disabled = true;
    try {
      const res = await window.api.sshSave(payload);
      if (!res || !res.success) return showToast(`${t('updateError')}: ${(res && res.error) || ''}`, 'error', 7000);
      upsert('ssh', res.profile);
      const wasNew = !sshEditingId;
      closeSshForm();
      if (wasNew) {
        state.selectedSshId = res.profile.id;
        await window.api.saveState({ selectedSshId: res.profile.id });
      }
      await useType('ssh');
      renderActiveServer();
      showToast(t(wasNew ? 'importedCount' : 'credentialsSaved', { n: 1 }), 'success');
    } catch (e) {
      showToast(`${t('updateError')}: ${e.message}`, 'error');
    } finally {
      btn.disabled = false;
    }
  }

  async function renameWg(p) {
    const name = await showConfirm({ title: t('renameProfile'), message: '', okText: t('saveChanges'), input: { value: p.name } });
    if (typeof name !== 'string' || !name.trim()) return;
    const res = await window.api.tunnelRename({ kind: 'wireguard', id: p.id, name: name.trim() });
    if (res && res.success) {
      upsert('wireguard', res.profile);
      render();
      renderActiveServer();
    }
  }

  // ---------------- import (paste / file / QR / drag & drop) ----------------
  /**
   * Imports any supported config text. Returns true when the text was recognised and handled
   * (also on a handled error), false when it is not an SSH / WireGuard / OpenVPN / V2Ray config.
   */
  async function tryImportText(text, fileName, source, name) {
    let res;
    try {
      res = await window.api.importConfigText({ text, fileName: fileName || '', name: name || '' });
    } catch (e) {
      showToast(`${t('ovpnImportFailed')}: ${e.message}`, 'error');
      return true;
    }
    if (!res) return false;
    if (!res.kind) {
      if (source === 'qr') return false; // let the QR flow try subscriptions etc.
      showToast(res.error || t('qrNoCodeFound'), 'error', 7000);
      return true;
    }
    if (!res.success) {
      showToast(`${t('ovpnImportFailed')}: ${res.error || ''}`, 'error', 8000);
      return true;
    }
    if (res.kind === 'wireguard') {
      upsert('wireguard', res.profile);
      await useType('wireguard');
      switchTab('tab-servers');
      renderActiveServer();
      showToast(`WireGuard: ${res.profile.name}`, 'success');
      return true;
    }
    if (res.kind === 'openvpn') {
      if (state.vpnType !== 'openvpn') await switchVpnType('openvpn');
      switchTab('tab-servers');
      await handleOvpnImportResult(res); // asks for username / password when the config needs them
      applyVpnType(state.vpnType);
      return true;
    }
    if (res.kind === 'ssh') {
      const d = res.draft;
      await useType('ssh');
      switchTab('tab-servers');
      if (d.host && d.port && d.username && d.password) {
        const saved = await window.api.sshSave(d);
        if (saved && saved.success) {
          upsert('ssh', saved.profile);
          state.selectedSshId = saved.profile.id;
          await window.api.saveState({ selectedSshId: saved.profile.id });
          render();
          renderActiveServer();
          applyVpnType(state.vpnType);
          showToast(`SSH: ${saved.profile.name}`, 'success');
          return true;
        }
      }
      openSshForm(null, d); // incomplete → let the user fill in the rest
      return true;
    }
    if (res.kind === 'links') {
      if (!res.servers || !res.servers.length) {
        showToast(t('qrNoCodeFound'), 'error');
        return true;
      }
      if (state.vpnType !== 'v2ray') await switchVpnType('v2ray');
      await addParsedServers(res.servers);
      switchTab('tab-servers');
      showToast(t('importedCount', { n: res.servers.length }), 'success');
      return true;
    }
    return false;
  }

  function openPaste() {
    $('tpaste-text').value = '';
    $('tpaste-name').value = '';
    $('tpaste-modal').classList.add('active');
    setTimeout(() => $('tpaste-text').focus(), 30);
  }

  function closePaste() {
    $('tpaste-modal').classList.remove('active');
    $('tpaste-text').value = '';
  }

  // ---------------- drag & drop ----------------
  function setupDragDrop() {
    const overlay = $('drop-overlay');
    let depth = 0;
    const hasFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
    const hide = () => {
      depth = 0;
      overlay.classList.remove('is-active');
    };
    window.addEventListener('dragenter', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth++;
      overlay.classList.add('is-active');
    });
    window.addEventListener('dragover', (e) => {
      // without this the browser would open the file instead of handing it to us
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = hasFiles(e) ? 'copy' : 'none';
    });
    window.addEventListener('dragleave', (e) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) overlay.classList.remove('is-active');
    });
    window.addEventListener('drop', async (e) => {
      e.preventDefault();
      hide();
      const files = Array.from((e.dataTransfer && e.dataTransfer.files) || []).slice(0, 20);
      if (!files.length) {
        const text = e.dataTransfer && e.dataTransfer.getData('text/plain');
        if (text) await tryImportText(text, '', 'drop');
        return;
      }
      for (const f of files) {
        if (f.size > MAX_DROP_BYTES) {
          showToast(`${f.name}: ${t('fileTooLarge')}`, 'error');
          continue;
        }
        let text = '';
        try {
          text = await f.text();
        } catch (err) {
          continue;
        }
        await tryImportText(text, f.name, 'drop');
      }
    });
  }

  // ---------------- wiring ----------------
  function setup() {
    $('btn-ssh-add').addEventListener('click', () => openSshForm(null));
    $('btn-ssh-paste').addEventListener('click', openPaste);
    $('btn-wg-paste').addEventListener('click', openPaste);
    $('btn-ssh-scan').addEventListener('click', () => openQrScanner('config'));
    $('btn-wg-scan').addEventListener('click', () => openQrScanner('config'));
    $('btn-wg-import').addEventListener('click', async () => {
      const btn = $('btn-wg-import');
      btn.disabled = true;
      try {
        const res = await window.api.wgImport({});
        if (res && res.canceled) return;
        if (!res || !res.success) return showToast(`${t('ovpnImportFailed')}: ${(res && res.error) || ''}`, 'error', 8000);
        upsert('wireguard', res.profile);
        await useType('wireguard');
        renderActiveServer();
        showToast(`WireGuard: ${res.profile.name}`, 'success');
      } finally {
        btn.disabled = false;
      }
    });

    $('btn-ssh-save').addEventListener('click', saveSsh);
    $('btn-ssh-cancel').addEventListener('click', closeSshForm);
    $('btn-close-ssh').addEventListener('click', closeSshForm);
    $('btn-ssh-pass-eye').addEventListener('click', () => {
      const pass = $('ssh-pass');
      const show = pass.type === 'password';
      pass.type = show ? 'text' : 'password';
      $('btn-ssh-pass-eye').setAttribute('aria-pressed', show ? 'true' : 'false');
    });
    $('ssh-modal').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.tagName === 'INPUT') {
        e.preventDefault();
        saveSsh();
      }
    });

    $('btn-tpaste-cancel').addEventListener('click', closePaste);
    $('btn-close-tpaste').addEventListener('click', closePaste);
    $('btn-tpaste-ok').addEventListener('click', async () => {
      const text = $('tpaste-text').value.trim();
      if (!text) return $('tpaste-text').focus();
      const btn = $('btn-tpaste-ok');
      btn.disabled = true;
      try {
        const name = $('tpaste-name').value.trim();
        closePaste();
        await tryImportText(text, '', 'paste', name);
      } finally {
        btn.disabled = false;
      }
    });

    // Escape / backdrop close for our dialogs
    const closers = { 'ssh-modal': closeSshForm, 'tpaste-modal': closePaste };
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      for (const id of Object.keys(closers)) {
        if ($(id).classList.contains('active')) {
          e.preventDefault();
          closers[id]();
          return;
        }
      }
    });
    Object.keys(closers).forEach((id) => {
      $(id).addEventListener('mousedown', (e) => {
        if (e.target === $(id)) closers[id]();
      });
    });

    if (!IS_ANDROID) setupDragDrop();
    render();
  }

  window.tunnels = { render, renderActive, prepareConnect, tryImportText, openSshForm };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setup);
  else setup();
})();
