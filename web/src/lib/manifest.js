const SENSITIVE_KEY = /(patient[_-]?(id|name|email)|subject|direct_identifier|email|phone|address|birth|dob|mrn|passport|national_id|raw|source_file|file_name|uploaded_file|prediction_rows|patient_rows|patient_records|profile_inputs|(^|_)(record|records|row|rows|prediction|predictions|profile|profiles)(_|$))/i;
const BUILD_INFO = typeof __GDC_LENS_BUILD_INFO__ !== 'undefined' ? __GDC_LENS_BUILD_INFO__ : {
  appVersion: '1.1.0',
  dependencyVersions: {},
  nodeVersion: null,
};
const BUILD_ENV = import.meta.env || {};
export const RUN_MANIFEST_BUILD = { ...BUILD_INFO, gitCommit: BUILD_ENV.VITE_GIT_COMMIT || null };

function safeConfig(value, depth = 0) {
  if (depth > 4 || value == null) return null;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') return value.slice(0, 300);
  if (Array.isArray(value)) {
    if (value.some(item => item && typeof item === 'object')) return null;
    return value.slice(0, 40).map(item => safeConfig(item, depth + 1));
  }
  if (typeof value === 'object') {
    const output = {};
    for (const [key, item] of Object.entries(value)) {
      if (SENSITIVE_KEY.test(key)) continue;
      const safe = safeConfig(item, depth + 1);
      if (safe !== null || item === null) output[key] = safe;
    }
    return output;
  }
  return null;
}

export async function sha256Text(input) {
  if (!globalThis.crypto?.subtle) return null;
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input)
    : input instanceof ArrayBuffer ? new Uint8Array(input)
    : ArrayBuffer.isView(input) ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
    : new TextEncoder().encode(String(input));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2,'0')).join('');
}

export function createRunManifest({
  route,
  engine = 'browser-local',
  sourceKind = 'not applicable',
  sourceBytes = null,
  sourceRows = null,
  sourceSha256 = null,
  configuration = {},
  modelIdentifier = null,
  bundledModelSha256 = null,
  externalModelSha256 = null,
} = {}) {
  const buildEnv = import.meta.env || {};
  const appVersion = BUILD_INFO.appVersion || buildEnv.VITE_APP_VERSION || '1.1.0';
  const gitCommit = buildEnv.VITE_GIT_COMMIT || null;
  return {
    schema: 'gdclens.run_manifest.v1',
    product: 'GDC Lens',
    route: route || 'unknown',
    generated_at: new Date().toISOString(),
    software: {
      app_version: appVersion,
      git_commit: gitCommit,
      engine,
      runtime: 'JavaScript',
      browser: globalThis.navigator?.userAgent || null,
      dependency_versions: BUILD_INFO.dependencyVersions || {},
      build_node_version: BUILD_INFO.nodeVersion || null,
      language: globalThis.navigator?.language || null,
      timezone: globalThis.Intl?.DateTimeFormat?.().resolvedOptions?.().timeZone || null,
    },
    source: {
      kind: sourceKind,
      byte_length: Number.isFinite(sourceBytes) ? sourceBytes : null,
      row_count: Number.isFinite(sourceRows) ? sourceRows : null,
      sha256: /^[a-f0-9]{64}$/i.test(String(sourceSha256 || '')) ? sourceSha256 : null,
      sha256_is_a_reproducibility_fingerprint_not_anonymisation: true,
    },
    model: {
      identifier: modelIdentifier,
      bundled_reference_sha256: /^[a-f0-9]{64}$/i.test(String(bundledModelSha256 || '')) ? bundledModelSha256 : null,
      external_artifact_sha256: /^[a-f0-9]{64}$/i.test(String(externalModelSha256 || '')) ? externalModelSha256 : null,
      external_artifact_verified: Boolean(externalModelSha256),
    },
    configuration: safeConfig(configuration),
    privacy: {
      patient_level_rows_exported: false,
      direct_identifier_values_exported: false,
      uploaded_source_file_embedded: false,
      exact_predictor_profile_inputs_stored: false,
    },
  };
}
