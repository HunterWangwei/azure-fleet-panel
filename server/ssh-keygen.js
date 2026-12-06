import crypto from 'node:crypto';

function sshStr(val) {
  const buf = Buffer.isBuffer(val) ? val : Buffer.from(String(val), 'utf8');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(buf.length, 0);
  return Buffer.concat([len, buf]);
}

function sshU32(num) {
  const buf = Buffer.alloc(4);
  buf.writeUInt32BE(num >>> 0, 0);
  return buf;
}

function sshMpint(base64urlStr) {
  let buf = Buffer.from(base64urlStr, 'base64url');
  while (buf.length > 1 && buf[0] === 0x00 && (buf[1] & 0x80) === 0) {
    buf = buf.subarray(1);
  }
  if (buf[0] & 0x80) {
    buf = Buffer.concat([Buffer.from([0x00]), buf]);
  }
  return sshStr(buf);
}

export function computeOpenSshFingerprint(wireBlob) {
  const digest = crypto.createHash('sha256').update(wireBlob).digest('base64').replace(/=+$/, '');
  return `SHA256:${digest}`;
}

export function parsePublicKeyInfo(rawPublicKey) {
  const trimmed = String(rawPublicKey || '').trim().replace(/\r?\n/g, ' ');
  const parts = trimmed.split(/\s+/);
  if (parts.length < 2) {
    throw new Error('SSH 公钥格式不完整（需包含算法前缀与 Base64 主体）');
  }
  const [keyType, b64Body, ...commentParts] = parts;
  if (!/^(ssh-(ed25519|rsa)|ecdsa-sha2-nistp(256|384|521))$/.test(keyType)) {
    throw new Error('SSH 公钥格式不正确（需以 ssh-ed25519 / ssh-rsa / ecdsa-sha2-nistp* 开头）');
  }
  if (!/^[A-Za-z0-9+/=]+$/.test(b64Body)) {
    throw new Error('SSH 公钥 Base64 内容包含非法字符');
  }
  const wireBlob = Buffer.from(b64Body, 'base64');
  if (wireBlob.length < 16) {
    throw new Error('SSH 公钥内容长度异常');
  }
  const algorithm = keyType === 'ssh-ed25519'
    ? 'Ed25519'
    : keyType === 'ssh-rsa'
      ? 'RSA'
      : 'ECDSA';
  const fingerprint = computeOpenSshFingerprint(wireBlob);
  return {
    normalizedPublicKey: commentParts.length ? `${keyType} ${b64Body} ${commentParts.join(' ')}` : `${keyType} ${b64Body}`,
    algorithm,
    fingerprint,
  };
}

export function sanitizeKeyFilename(name) {
  const cleaned = String(name || 'id_ed25519')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || 'azure-fleet-key';
}

/**
 * Generates standard OpenSSH keypairs (Ed25519 or RSA 4096) compatible with
 * Azure, AWS, Aliyun, Tencent Cloud, GCP, Oracle Cloud, OpenSSH CLI, Termius, Xshell & FinalShell.
 */
export function generateSshKeyPair({ name = 'azure-fleet', type = 'ed25519', comment = '' } = {}) {
  const keyComment = (comment || name || 'azure-fleet').trim().replace(/\s+/g, '-');
  const normalizedType = String(type || 'ed25519').toLowerCase();

  if (normalizedType === 'rsa' || normalizedType === 'rsa4096' || normalizedType === 'rsa-4096') {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 4096 });
    const pubJwk = publicKey.export({ format: 'jwk' });
    const wireBlob = Buffer.concat([
      sshStr('ssh-rsa'),
      sshMpint(pubJwk.e),
      sshMpint(pubJwk.n),
    ]);
    const publicKeyStr = `ssh-rsa ${wireBlob.toString('base64')} ${keyComment}`;
    const privateKeyPem = privateKey.export({ type: 'pkcs1', format: 'pem' });
    return {
      algorithm: 'RSA 4096',
      fingerprint: computeOpenSshFingerprint(wireBlob),
      publicKey: publicKeyStr,
      privateKey: privateKeyPem,
      filenameBase: sanitizeKeyFilename(name || 'id_rsa_4096'),
    };
  }

  // Default: Ed25519 in genuine OpenSSH v1 format (openssh-key-v1\0)
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  const privJwk = privateKey.export({ format: 'jwk' });
  const pubRaw = Buffer.from(privJwk.x, 'base64url'); // 32-byte public key
  const seedRaw = Buffer.from(privJwk.d, 'base64url'); // 32-byte private seed
  const edPriv64 = Buffer.concat([seedRaw, pubRaw]); // 64-byte OpenSSH Ed25519 secret

  const pubWireBlob = Buffer.concat([sshStr('ssh-ed25519'), sshStr(pubRaw)]);
  const checkInt = crypto.randomBytes(4).readUInt32BE(0);
  let privInner = Buffer.concat([
    sshU32(checkInt),
    sshU32(checkInt),
    sshStr('ssh-ed25519'),
    sshStr(pubRaw),
    sshStr(edPriv64),
    sshStr(keyComment),
  ]);
  const padLen = (8 - (privInner.length % 8)) % 8;
  if (padLen > 0) {
    const pad = Buffer.alloc(padLen);
    for (let i = 0; i < padLen; i += 1) pad[i] = i + 1;
    privInner = Buffer.concat([privInner, pad]);
  }

  const opensshContainer = Buffer.concat([
    Buffer.from('openssh-key-v1\0', 'ascii'),
    sshStr('none'),
    sshStr('none'),
    sshStr(Buffer.alloc(0)),
    sshU32(1),
    sshStr(pubWireBlob),
    sshStr(privInner),
  ]);
  const b64Lines = opensshContainer.toString('base64').match(/.{1,70}/g).join('\n');
  const privateKeyPem = `-----BEGIN OPENSSH PRIVATE KEY-----\n${b64Lines}\n-----END OPENSSH PRIVATE KEY-----\n`;
  const publicKeyStr = `ssh-ed25519 ${pubWireBlob.toString('base64')} ${keyComment}`;

  return {
    algorithm: 'Ed25519',
    fingerprint: computeOpenSshFingerprint(pubWireBlob),
    publicKey: publicKeyStr,
    privateKey: privateKeyPem,
    filenameBase: sanitizeKeyFilename(name || 'id_ed25519'),
  };
}
