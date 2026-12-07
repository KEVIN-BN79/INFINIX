const querystring = require('querystring');

function safeBase64Decode(str) {
  if (!str) return '';
  try {
    let s = str.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4 !== 0) {
      s += '=';
    }
    return Buffer.from(s, 'base64').toString('utf-8');
  } catch (err) {
    return '';
  }
}

function safeDecodeURIComponent(str) {
  if (!str || typeof str !== 'string') return '';
  try {
    return decodeURIComponent(str);
  } catch (err) {
    return str;
  }
}

/** Splits "host:port" / "[v6]:port" (an optional trailing "/..." is ignored). */
function splitHostPort(hostPort, defPort) {
  let hp = String(hostPort || '').trim();
  const slash = hp.indexOf('/');
  if (slash >= 0) hp = hp.substring(0, slash);
  let server = hp;
  let port = defPort;
  if (hp.startsWith('[')) {
    const end = hp.indexOf(']');
    server = hp.substring(1, end > 0 ? end : hp.length);
    const rest = end > 0 ? hp.substring(end + 1) : '';
    if (rest.startsWith(':')) port = parseInt(rest.substring(1), 10) || defPort;
  } else {
    const colonIdx = hp.lastIndexOf(':');
    if (colonIdx > 0 && hp.indexOf(':') === colonIdx) {
      server = hp.substring(0, colonIdx);
      port = parseInt(hp.substring(colonIdx + 1), 10) || defPort;
    }
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) port = defPort;
  return { server: server.trim(), port };
}

/** querystring values are already decoded once; decode again only if still percent-encoded. */
function qv(v) {
  if (Array.isArray(v)) v = v[0];
  if (v === undefined || v === null) return '';
  const str = String(v);
  return /%[0-9A-Fa-f]{2}/.test(str) ? safeDecodeURIComponent(str) : str;
}

function truthy(v) {
  const x = qv(v).toLowerCase();
  return x === '1' || x === 'true' || x === 'yes';
}

/** Transport + TLS fields shared by vless / trojan share-links (Xray / v2rayN format). */
function commonStreamFields(q, server, defaultSecurity) {
  const transportType = (qv(q.type) || 'tcp').toLowerCase();
  const pathVal = qv(q.path);
  const hostVal = qv(q.host);
  let security = (qv(q.security) || defaultSecurity).toLowerCase();
  if (security === 'xtls') security = 'tls';
  return {
    security,
    headerType: (qv(q.headerType) || qv(q.headertype)).toLowerCase(),
    sni: qv(q.sni) || qv(q.peer) || hostVal.split(',')[0] || server,
    pbk: qv(q.pbk),
    sid: qv(q.sid),
    spx: qv(q.spx),
    fp: qv(q.fp) || 'chrome',
    allowInsecure: truthy(q.allowInsecure) || truthy(q.insecure) || truthy(q.allow_insecure),
    pcs: qv(q.pcs).trim(),
    transportType: transportType === 'h2' ? 'http' : transportType,
    wsPath: pathVal,
    wsHost: hostVal,
    xhttpPath: pathVal || '/',
    xhttpHost: hostVal,
    xhttpMode: qv(q.mode) || 'auto',
    xhttpExtra: qv(q.extra),
    grpcServiceName: qv(q.serviceName) || (transportType === 'grpc' ? pathVal : ''),
    grpcAuthority: qv(q.authority),
    kcpSeed: qv(q.seed),
    grpcMultiMode: qv(q.mode).toLowerCase() === 'multi',
    alpn: qv(q.alpn)
  };
}

function parseLink(link, groupName = 'Custom') {
  if (!link || typeof link !== 'string') return null;
  link = link.trim();

  if (link.startsWith('vless://')) {
    return parseVless(link, groupName);
  } else if (link.startsWith('vmess://')) {
    return parseVmess(link, groupName);
  } else if (link.startsWith('trojan://')) {
    return parseTrojan(link, groupName);
  } else if (link.startsWith('ss://')) {
    return parseShadowsocks(link, groupName);
  } else if (link.startsWith('hysteria2://') || link.startsWith('hy2://')) {
    return parseHysteria2(link, groupName);
  } else if (link.startsWith('tuic://')) {
    return parseTuic(link, groupName);
  }
  return null;
}

function parseVless(link, groupName) {
  try {
    let withoutScheme = link.substring('vless://'.length);
    let remark = '';
    const hashIdx = withoutScheme.indexOf('#');
    if (hashIdx >= 0) {
      remark = safeDecodeURIComponent(withoutScheme.substring(hashIdx + 1).trim());
      withoutScheme = withoutScheme.substring(0, hashIdx);
    }

    let queryStr = '';
    const qIdx = withoutScheme.indexOf('?');
    if (qIdx >= 0) {
      queryStr = withoutScheme.substring(qIdx + 1);
      withoutScheme = withoutScheme.substring(0, qIdx);
    }

    const atIdx = withoutScheme.indexOf('@');
    if (atIdx < 0) return null;

    const uuid = safeDecodeURIComponent(withoutScheme.substring(0, atIdx).trim());
    const { server, port } = splitHostPort(withoutScheme.substring(atIdx + 1), 443);
    if (!server || !uuid) return null;

    const q = querystring.parse(queryStr);
    return {
      id: Math.random().toString(36).substring(2, 10),
      tag: remark || `VLESS-${server}`,
      protocol: 'vless',
      server,
      serverPort: port,
      uuid,
      encryption: qv(q.encryption),
      flow: qv(q.flow),
      ...commonStreamFields(q, server, 'none'),
      latency: 0,
      latencyText: '-',
      latencyColor: '#64748b',
      group: groupName,
      originalLink: link
    };
  } catch (err) {
    return null;
  }
}

function parseVmess(link, groupName) {
  try {
    const b64 = link.substring('vmess://'.length).trim();
    const decoded = safeBase64Decode(b64);
    if (!decoded) return null;

    const json = JSON.parse(decoded);
    const server = String(json.add || '').trim();
    if (!server) return null;
    let port = parseInt(json.port, 10);
    if (!Number.isInteger(port) || port < 1 || port > 65535) port = 443;
    const tls = String(json.tls || '').toLowerCase();
    let net = String(json.net || 'tcp').toLowerCase();
    if (net === 'h2') net = 'http';
    const pathVal = json.path ? String(json.path) : '';
    const hostVal = json.host ? String(json.host) : '';
    const headerType = String(json.type || '').toLowerCase();
    const yes = (v) => v === true || v === 1 || v === '1' || v === 'true';

    return {
      id: Math.random().toString(36).substring(2, 10),
      tag: json.ps || `VMess-${server}`,
      protocol: 'vmess',
      server,
      serverPort: port,
      uuid: String(json.id || ''),
      alterId: parseInt(json.aid, 10) || 0,
      vmessCipher: String(json.scy || 'auto'),
      security: tls === 'reality' ? 'reality' : ((tls === 'tls' || tls === 'true' || tls === 'xtls') ? 'tls' : 'none'),
      headerType: net === 'tcp' ? headerType : '',
      sni: json.sni || hostVal.split(',')[0] || server,
      pbk: json.pbk || '',
      sid: json.sid || '',
      spx: json.spx || '',
      fp: json.fp || 'chrome',
      allowInsecure: yes(json.allowInsecure) || yes(json.insecure) || yes(json['skip-cert-verify']),
      pcs: String(json.pcs || '').trim(),
      transportType: net,
      wsPath: pathVal || '/',
      wsHost: hostVal,
      xhttpPath: pathVal || '/',
      xhttpHost: hostVal,
      xhttpMode: json.mode || 'auto',
      grpcServiceName: net === 'grpc' ? (json.serviceName || pathVal) : '',
      grpcAuthority: json.authority || '',
      grpcMultiMode: net === 'grpc' && headerType === 'multi',
      alpn: json.alpn || '',
      latency: 0,
      latencyText: '-',
      latencyColor: '#64748b',
      group: groupName,
      originalLink: link
    };
  } catch (err) {
    return null;
  }
}

function parseTrojan(link, groupName) {
  try {
    let withoutScheme = link.substring('trojan://'.length);
    let remark = '';
    const hashIdx = withoutScheme.indexOf('#');
    if (hashIdx >= 0) {
      remark = safeDecodeURIComponent(withoutScheme.substring(hashIdx + 1).trim());
      withoutScheme = withoutScheme.substring(0, hashIdx);
    }

    let queryStr = '';
    const qIdx = withoutScheme.indexOf('?');
    if (qIdx >= 0) {
      queryStr = withoutScheme.substring(qIdx + 1);
      withoutScheme = withoutScheme.substring(0, qIdx);
    }

    const atIdx = withoutScheme.lastIndexOf('@');
    if (atIdx < 0) return null;

    const password = safeDecodeURIComponent(withoutScheme.substring(0, atIdx).trim());
    const { server, port } = splitHostPort(withoutScheme.substring(atIdx + 1), 443);
    if (!server || !password) return null;

    const q = querystring.parse(queryStr);
    return {
      id: Math.random().toString(36).substring(2, 10),
      tag: remark || `Trojan-${server}`,
      protocol: 'trojan',
      server,
      serverPort: port,
      password,
      ...commonStreamFields(q, server, 'tls'),
      latency: 0,
      latencyText: '-',
      latencyColor: '#64748b',
      group: groupName,
      originalLink: link
    };
  } catch (err) {
    return null;
  }
}

function parseHysteria2(link, groupName) {
  try {
    const isHy2 = link.startsWith('hy2://');
    const schemeLen = isHy2 ? 'hy2://'.length : 'hysteria2://'.length;
    let withoutScheme = link.substring(schemeLen);
    let remark = '';
    const hashIdx = withoutScheme.indexOf('#');
    if (hashIdx >= 0) {
      remark = safeDecodeURIComponent(withoutScheme.substring(hashIdx + 1).trim());
      withoutScheme = withoutScheme.substring(0, hashIdx);
    }

    let queryStr = '';
    const qIdx = withoutScheme.indexOf('?');
    if (qIdx >= 0) {
      queryStr = withoutScheme.substring(qIdx + 1);
      withoutScheme = withoutScheme.substring(0, qIdx);
    }

    const atIdx = withoutScheme.lastIndexOf('@');
    if (atIdx < 0) return null;

    const password = safeDecodeURIComponent(withoutScheme.substring(0, atIdx).trim());
    let hp = withoutScheme.substring(atIdx + 1).trim();
    // port hopping form host:443,20000-30000 → first port connects, the range goes to server_ports
    let hopPorts = '';
    const hopMatch = hp.match(/^(.*:)(\d+)([,-][\d,-]+)\/?$/);
    if (hopMatch) {
      hopPorts = (hopMatch[2] + hopMatch[3]).replace(/^,|,$/g, '');
      hp = hopMatch[1] + hopMatch[2];
    }
    const { server, port } = splitHostPort(hp, 443);
    if (!server) return null;

    const q = querystring.parse(queryStr);
    return {
      id: Math.random().toString(36).substring(2, 10),
      tag: remark || `Hysteria2-${server}`,
      protocol: 'hysteria2',
      server,
      serverPort: port,
      password,
      sni: qv(q.sni) || qv(q.peer) || server,
      allowInsecure: truthy(q.insecure) || truthy(q.allowInsecure),
      obfsType: qv(q.obfs) === 'none' ? '' : qv(q.obfs),
      obfsPassword: qv(q['obfs-password']),
      alpn: qv(q.alpn),
      hopPorts: hopPorts || qv(q.mport),
      upMbps: parseInt(qv(q.upmbps), 10) || 0,
      downMbps: parseInt(qv(q.downmbps), 10) || 0,
      latency: 0,
      latencyText: '-',
      latencyColor: '#64748b',
      group: groupName,
      originalLink: link
    };
  } catch (err) {
    return null;
  }
}

function parseShadowsocks(link, groupName) {
  try {
    let withoutScheme = link.substring('ss://'.length);
    let remark = '';
    const hashIdx = withoutScheme.indexOf('#');
    if (hashIdx >= 0) {
      remark = safeDecodeURIComponent(withoutScheme.substring(hashIdx + 1).trim());
      withoutScheme = withoutScheme.substring(0, hashIdx);
    }
    let queryStr = '';
    const qIdx = withoutScheme.indexOf('?');
    if (qIdx >= 0) {
      queryStr = withoutScheme.substring(qIdx + 1);
      withoutScheme = withoutScheme.substring(0, qIdx);
    }
    withoutScheme = withoutScheme.replace(/\/$/, '');

    // Legacy form: ss://BASE64(method:password@host:port)
    if (withoutScheme.indexOf('@') < 0) {
      const decoded = safeBase64Decode(withoutScheme);
      if (!decoded || !decoded.includes('@')) return null;
      withoutScheme = decoded.trim();
    }

    const atIdx = withoutScheme.lastIndexOf('@');
    let userInfo = withoutScheme.substring(0, atIdx);
    const { server, port } = splitHostPort(withoutScheme.substring(atIdx + 1), 8388);

    // SIP002: userinfo is base64url(method:password) or percent-encoded method:password (SS-2022)
    const plain = safeDecodeURIComponent(userInfo);
    if (plain.includes(':')) userInfo = plain;
    else userInfo = safeBase64Decode(userInfo);
    const colon = userInfo.indexOf(':');
    if (colon <= 0 || !server) return null;
    const method = userInfo.substring(0, colon).trim().toLowerCase();
    const password = userInfo.substring(colon + 1);

    // SIP003 plugin: "obfs-local;obfs=http;obfs-host=x" / "v2ray-plugin;tls;host=x"
    const q = querystring.parse(queryStr);
    let ssPlugin = '';
    let ssPluginOpts = '';
    const pluginRaw = qv(q.plugin);
    if (pluginRaw) {
      const semi = pluginRaw.indexOf(';');
      ssPlugin = (semi >= 0 ? pluginRaw.substring(0, semi) : pluginRaw).trim();
      ssPluginOpts = semi >= 0 ? pluginRaw.substring(semi + 1).trim() : '';
      if (ssPlugin === 'simple-obfs') ssPlugin = 'obfs-local';
    }

    return {
      id: Math.random().toString(36).substring(2, 10),
      tag: remark || `SS-${server}`,
      protocol: 'shadowsocks',
      server,
      serverPort: port,
      ssMethod: method,
      password,
      ssPlugin,
      ssPluginOpts,
      security: 'none',
      latency: 0,
      latencyText: '-',
      latencyColor: '#64748b',
      group: groupName,
      originalLink: link
    };
  } catch (err) {
    return null;
  }
}

function parseTuic(link, groupName) {
  try {
    let withoutScheme = link.substring('tuic://'.length);
    let remark = '';
    const hashIdx = withoutScheme.indexOf('#');
    if (hashIdx >= 0) {
      remark = safeDecodeURIComponent(withoutScheme.substring(hashIdx + 1).trim());
      withoutScheme = withoutScheme.substring(0, hashIdx);
    }
    let queryStr = '';
    const qIdx = withoutScheme.indexOf('?');
    if (qIdx >= 0) {
      queryStr = withoutScheme.substring(qIdx + 1);
      withoutScheme = withoutScheme.substring(0, qIdx);
    }
    const atIdx = withoutScheme.lastIndexOf('@');
    if (atIdx < 0) return null;
    const cred = safeDecodeURIComponent(withoutScheme.substring(0, atIdx));
    const c = cred.indexOf(':');
    const uuid = c >= 0 ? cred.substring(0, c) : cred;
    const password = c >= 0 ? cred.substring(c + 1) : '';
    const { server, port } = splitHostPort(withoutScheme.substring(atIdx + 1), 443);
    if (!server || !uuid) return null;
    const q = querystring.parse(queryStr);
    return {
      id: Math.random().toString(36).substring(2, 10),
      tag: remark || `TUIC-${server}`,
      protocol: 'tuic',
      server,
      serverPort: port,
      uuid,
      password,
      security: 'tls',
      sni: qv(q.sni) || server,
      alpn: qv(q.alpn) || 'h3',
      allowInsecure: truthy(q.allow_insecure) || truthy(q.insecure) || truthy(q.allowInsecure),
      congestionControl: qv(q.congestion_control) || 'bbr',
      udpRelayMode: qv(q.udp_relay_mode) || 'native',
      latency: 0,
      latencyText: '-',
      latencyColor: '#64748b',
      group: groupName,
      originalLink: link
    };
  } catch (err) {
    return null;
  }
}

function parseBatch(text, groupName = 'Custom') {
  if (!text || typeof text !== 'string') return [];
  let trimmed = text.trim();

  // Try decoding as base64 first if it does not contain protocol links
  if (!trimmed.includes('://')) {
    const decoded = safeBase64Decode(trimmed);
    if (decoded && (decoded.includes('://') || decoded.includes('{'))) {
      trimmed = decoded;
    }
  }

  const lines = trimmed.split(/[\r\n]+/);
  const servers = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;

    const s = parseLink(line, groupName);
    if (s) {
      servers.push(s);
    }
  }

  return servers;
}

module.exports = {
  parseLink,
  splitHostPort,
  parseBatch,
  safeBase64Decode
};
