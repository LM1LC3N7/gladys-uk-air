// The manifest is the contract with Gladys and the store: these tests tie it to
// the code. They also guard the texts (UTF-8 without BOM, mojibake or control
// bytes, no claim of an encryption), the versions (agreeing, never written in
// the code or a test) and the attribution UK-AIR asks for.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { DEFAULT_CONFIG } from '../src/config.js';
import {
  ACTIONS,
  FORECAST,
  MAX_PLACES,
  MAX_STATIONS,
  PLACE,
  STATION,
  TRIGGERS,
  USER_AGENT,
} from '../src/constants.js';
import { deviceOf } from '../src/devices.js';
import { BANDS } from '../src/feeds.js';
import { attribution } from '../src/i18n.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (path) => readFileSync(join(ROOT, path), 'utf8');
const manifest = JSON.parse(read('gladys-assistant-integration.json'));
const pkg = JSON.parse(read('package.json'));
const lock = JSON.parse(read('package-lock.json'));
const index = read('index.js');

const SKIP = new Set(['node_modules', '.git']);
const TEXT = /\.(js|mjs|json|md|yml|yaml)$|^(Dockerfile|LICENSE|\.\w+ignore)$/;
function textFiles(dir = ROOT) {
  const files = [];
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) files.push(...textFiles(path));
    else if (TEXT.test(name)) files.push(path);
  }
  return files;
}

function* texts(node, path = '') {
  if (Array.isArray(node)) {
    for (const [i, item] of node.entries()) yield* texts(item, `${path}[${i}]`);
  } else if (node && typeof node === 'object') {
    if ('en' in node || 'fr' in node) {
      yield [path, node];
      return;
    }
    for (const [key, value] of Object.entries(node)) yield* texts(value, `${path}.${key}`);
  }
}

// Built from strings: the characters stay out of the source.
const c = (...codes) => String.fromCharCode(...codes);
const MOJIBAKE = new RegExp(
  `${c(0xc3)}[${c(0x80)}-${c(0xbf)}]|${c(0xe2, 0x20ac)}|${c(0xc2)}[${c(0xa0)}-${c(0xbf)}]|${c(0xfffd)}`,
);
const CONTROL = [...Array(32).keys(), 127].filter((code) => ![9, 10, 13].includes(code));

test('every text file is UTF-8 without BOM, mojibake nor control bytes', () => {
  const files = textFiles();
  assert.ok(files.length > 20);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  for (const file of files) {
    const name = relative(ROOT, file);
    const bytes = readFileSync(file);
    const text = decoder.decode(bytes);
    assert.ok(!(bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf), `${name}: BOM`);
    assert.doesNotMatch(text, MOJIBAKE, `${name}: mojibake`);
    assert.ok(![...text].some((c) => CONTROL.includes(c.charCodeAt(0))), `${name}: control byte`);
  }
  assert.match(read('docs/fr.md'), /é/);
  assert.match(
    manifest.config_schema[0].description.fr,
    /Connecteur non officiel, sans lien avec Defra ni Ricardo, ni approuvé/,
  );
});

test('no text claims an encryption', () => {
  for (const file of textFiles()) {
    const name = relative(ROOT, file);
    if (name === 'LICENSE' || name.startsWith('test/')) continue;
    assert.doesNotMatch(read(name), /\bchiffr(é|e(ment|r)\b)|\bencrypt|\bcrypté/i, name);
  }
});

test('the four versions agree, as semver, and are read rather than written', () => {
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  assert.equal(manifest.version, pkg.version);
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.equal(manifest.docker_image, `ghcr.io/lm1lc3n7/${pkg.name}:${pkg.version}`);
  assert.equal(USER_AGENT, `${pkg.name}/${pkg.version} (+https://github.com/LM1LC3N7/${pkg.name})`);
  for (const file of textFiles(join(ROOT, 'src'))) {
    assert.ok(!readFileSync(file, 'utf8').includes(`'${pkg.version}'`), relative(ROOT, file));
  }
  assert.match(pkg.scripts.test, /--test-timeout=/);
});

test('the store basics', () => {
  assert.equal(manifest.manifest_version, 1);
  assert.equal(manifest.type, 'device');
  assert.match(manifest.gladys_version, /^>=5\.3\.\d+$/);
  assert.deepEqual(manifest.categories, ['environment']);
  assert.deepEqual(manifest.countries, ['GB']);
  assert.equal(manifest.keywords, undefined);
  assert.equal(manifest.location, true);
  assert.ok(manifest.name.length <= 30, manifest.name);
  for (const lang of ['en', 'fr']) {
    const length = manifest.description[lang].length;
    assert.ok(length >= 10 && length <= 100, `description.${lang}: ${length} characters`);
    assert.ok(read(`docs/${lang}.md`).length >= 300);
  }
  assert.match(manifest.description.en, /Unofficial/);
  assert.match(manifest.description.fr, /non officiel/);
  assert.match(read('docs/en.md'), /never been tested/i);
  assert.match(read('docs/fr.md'), /jamais\sété\stesté/i);
  for (const section of manifest.config_schema.filter((f) => f.type === 'section')) {
    assert.ok(!(section.key in DEFAULT_CONFIG));
    for (const lang of ['en', 'fr']) {
      assert.ok(section.description[lang].length <= 1000, `${section.key}.${lang} too long`);
    }
    for (const link of section.links ?? []) assert.match(link.url, /^https:\/\//);
  }
});

test('the attribution of UK-AIR, the line of its RSS files and the licence, everywhere the data is', () => {
  const exact =
    /© Crown \d{4} copyright Defra via uk-air\.defra\.gov\.uk, licenced under the Open Government\s+Licence \(OGL\)/;
  for (const where of [
    manifest.config_schema[0].description.en,
    manifest.config_schema[0].description.fr,
    attribution(Date.UTC(2028, 5, 1)).en,
    attribution(Date.UTC(2028, 5, 1)).fr,
    read('README.md'),
    read('docs/en.md'),
    read('docs/fr.md'),
    read('THIRD_PARTY_NOTICES.md'),
  ]) {
    assert.match(where, exact);
    assert.match(where, /\(c\) Ricardo-AEA/);
  }
  assert.match(attribution(Date.UTC(2028, 5, 1)).en, /Crown 2028/, 'the current year');
  const licence = 'https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/';
  assert.ok(manifest.config_schema[0].links.some((l) => l.url === licence));
  for (const doc of ['README.md', 'docs/en.md', 'docs/fr.md', 'THIRD_PARTY_NOTICES.md']) {
    assert.ok(read(doc).includes(licence), doc);
  }
});

test('no mark of Defra nor Ricardo in the displayed name', () => {
  const mark = /Defra|Ricardo|Crown/i;
  assert.doesNotMatch(manifest.name, mark);
  assert.doesNotMatch(`${manifest.description.en} ${manifest.description.fr}`, mark);
});

test('the license and the notices ship with the image, without any name in LICENSE', () => {
  const license = read('LICENSE');
  assert.match(license, /Apache License/);
  assert.match(license, /Copyright \[yyyy\] \[name of copyright owner\]/);
  assert.doesNotMatch(license, /Louis|lmilcent|LM1LC3N7/i);
  assert.equal(pkg.license, 'Apache-2.0');
  const notices = read('THIRD_PARTY_NOTICES.md');
  assert.match(notices, /Open Government Licence/);
  assert.match(notices, /gladys-testkit/);
  const dockerfile = read('Dockerfile');
  assert.match(dockerfile, /COPY .*LICENSE/);
  assert.match(dockerfile, /COPY .*THIRD_PARTY_NOTICES\.md/);
});

test('every text is bilingual', () => {
  for (const [path, text] of texts(manifest)) {
    assert.ok(text.en?.trim() && text.fr?.trim(), `${path} needs en and fr`);
  }
});

test('the configuration matches the code; no secret, no gladys_ key', () => {
  const fields = Object.fromEntries(manifest.config_schema.map((f) => [f.key, f]));
  for (const [key, value] of Object.entries(DEFAULT_CONFIG)) {
    assert.equal(fields[key]?.default, value, key);
  }
  for (const field of manifest.config_schema) {
    assert.ok(!field.key.startsWith('gladys_'), field.key);
    assert.notEqual(field.type, 'secret');
    if (field.default !== undefined) assert.equal(DEFAULT_CONFIG[field.key], field.default);
  }
  for (const lang of ['en', 'fr']) {
    assert.match(fields.stations.description[lang], new RegExp(`\\b${MAX_STATIONS}\\b`));
    assert.match(fields.forecast_places.description[lang], new RegExp(`\\b${MAX_PLACES}\\b`));
  }
});

test('the keys of the manifest are the keys of the code', () => {
  assert.deepEqual(manifest.actions.map((a) => a.key).sort(), Object.values(ACTIONS).sort());
  for (const name of Object.keys(ACTIONS)) assert.ok(index.includes(`onAction(ACTIONS.${name},`));
  for (const action of manifest.actions) assert.ok(action.timeout_seconds <= 120);
  const triggers = manifest.scene_triggers;
  assert.deepEqual(triggers.map((e) => e.key).sort(), Object.values(TRIGGERS).sort());
  for (const trigger of triggers) {
    const level = trigger.fields.find((f) => f.key === 'level');
    assert.deepEqual(
      level.options.map((o) => o.value),
      BANDS.slice(1).map((b) => b.key),
    );
    assert.ok(trigger.fields.every((f) => !f.required));
  }
  assert.equal(manifest.scene_actions, undefined);
  assert.equal(manifest.widgets, undefined);
});

test('every feature: read-only, a category of the core, every NOT NULL field, no option', () => {
  const gladys = createFakeGladys({ selector: 'uk-air' });
  const features = [STATION, PLACE].flatMap(
    (type) => deviceOf(gladys, { type, key: 'york', name: 'York' }).features,
  );
  assert.equal(features.length, 9);
  assert.equal(new Set(features.map((f) => f.external_id)).size, 9);
  assert.equal(new Set(features.map((f) => f.name)).size, 9);
  for (const feature of features) {
    assert.ok(
      ['airquality-sensor/aqi', 'text/text'].includes(`${feature.category}/${feature.type}`),
    );
    // The unit of the category is the US AQI: this index is another scale.
    assert.equal(feature.unit, undefined);
    assert.equal(feature.read_only, true);
    assert.equal(feature.supported_options, undefined);
    for (const key of ['name', 'min', 'max', 'read_only', 'has_feedback']) {
      assert.notEqual(feature[key], undefined, `${feature.external_id}.${key}`);
    }
  }
  assert.equal(PLACE, FORECAST);
});
