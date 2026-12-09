'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg']);
const REGISTRY_CANDIDATES = [
  'Docs/Shared/canonical-registry.json',
  '.workbench/canonical-registry.json',
  'canonical-registry.json',
];

const cache = new Map();

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(256 * 1024);
    let read;
    while ((read = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(read === buf.length ? buf : buf.subarray(0, read));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function findRegistryPath(root) {
  for (const rel of REGISTRY_CANDIDATES) {
    const abs = path.join(root, rel);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      return { rel, abs };
    }
  }
  return null;
}

function inspectCanonicalRegistry(root) {
  const found = findRegistryPath(root);
  if (!found) {
    return {
      exists: false,
      registryPath: null,
      ok: true,
      total: 0,
      okCount: 0,
      errors: [],
      slots: [],
    };
  }
  const stat = fs.statSync(found.abs);
  const cacheKey = `${found.abs}:${stat.mtimeMs}:${stat.size}`;
  if (cache.has(cacheKey)) {
    return cache.get(cacheKey);
  }

  let data;
  try {
    data = JSON.parse(fs.readFileSync(found.abs, 'utf8'));
  } catch (err) {
    return {
      exists: true,
      registryPath: found.rel,
      ok: false,
      total: 0,
      okCount: 0,
      errors: [`Invalid JSON in ${found.rel}: ${err.message}`],
      slots: [],
    };
  }

  const rawSlots = Array.isArray(data?.slots) ? data.slots : [];
  const slots = [];
  const errors = [];
  let okCount = 0;

  for (const item of rawSlots) {
    const id = String(item?.id || '');
    const rel = String(item?.active_path || item?.path || '');
    const kind = String(item?.kind || 'file');
    const domain = String(item?.domain || 'general');
    const localOnly = Boolean(item?.local_machine_only);
    const target = rel ? path.resolve(root, rel) : null;
    const within = target ? !path.relative(root, target).startsWith('..') : false;
    const exists = Boolean(target && within && fs.existsSync(target));

    let ok = true;
    let status = 'ok';
    if (!rel || !within) {
      ok = false;
      status = 'invalid_path';
    } else if (!exists) {
      if (localOnly) {
        status = 'local_only_absent';
      } else {
        ok = false;
        status = 'missing';
      }
    } else if (kind === 'file') {
      const st = fs.statSync(target);
      if (!st.isFile()) {
        ok = false;
        status = 'type_mismatch';
      } else if (item.sha256 && sha256File(target) !== item.sha256) {
        ok = false;
        status = 'hash_drift';
      }
    } else if (kind === 'directory' && !fs.statSync(target).isDirectory()) {
      ok = false;
      status = 'type_mismatch';
    }

    if (ok && Array.isArray(item?.variants)) {
      for (const variant of item.variants) {
        const vrel = String(variant?.path || '');
        if (!vrel) continue;
        const vabs = path.resolve(root, vrel);
        if (path.relative(root, vabs).startsWith('..')) {
          ok = false;
          status = 'variant_invalid';
          break;
        }
        if (!fs.existsSync(vabs)) {
          if (!localOnly) {
            ok = false;
            status = 'variant_missing';
            break;
          }
          continue;
        }
        if (fs.statSync(vabs).isFile() && variant.sha256 && sha256File(vabs) !== variant.sha256) {
          ok = false;
          status = 'variant_hash_drift';
          break;
        }
      }
    }

    if (ok) okCount++;
    else errors.push(`${id || rel}: ${status}`);

    const ext = rel ? path.extname(rel).toLowerCase() : '';
    slots.push({
      id,
      title: String(item?.title || item?.label || id || rel),
      domain,
      path: rel,
      kind,
      ok,
      status,
      isImage: kind === 'file' && exists && IMAGE_EXTS.has(ext),
      notes: String(item?.notes || item?.description || ''),
    });
  }

  const summary = {
    exists: true,
    registryPath: found.rel,
    ok: errors.length === 0,
    total: slots.length,
    okCount,
    errors,
    slots,
  };
  if (cache.size > 16) cache.clear();
  cache.set(cacheKey, summary);
  return summary;
}

module.exports = {
  inspectCanonicalRegistry,
};
