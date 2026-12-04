/**
 * Vitrine, guide et configurateur (kiosque.le-radar.ca, GitHub Pages) :
 * Pages n'envoie aucun en-tête de sécurité, chaque page porte sa CSP.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const root = join(import.meta.dirname, "..", "site");
const csp = (file: string) => readFileSync(join(root, file), "utf8").match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/)?.[1];

test("vitrine et guide : CSP sans script", () => {
  for (const file of ["index.html", "guide/index.html"]) {
    const policy = csp(file);
    assert.ok(policy, `CSP absente : ${file}`);
    assert.match(policy, /script-src 'none'/, file);
    assert.match(policy, /object-src 'none'/, file);
    assert.doesNotMatch(readFileSync(join(root, file), "utf8"), /<script\b/, `${file} : un script exige de revoir la CSP`);
  }
});

test("configurateur : scripts locaux seulement, radios.json du Radar", () => {
  const policy = csp("configurer/index.html");
  assert.ok(policy, "CSP absente");
  assert.match(policy, /script-src 'self'(;|$)/);
  assert.match(policy, /connect-src 'self' https:\/\/le-radar\.ca(;|$)/);
  assert.doesNotMatch(policy, /'unsafe-eval'|script-src[^;]*'unsafe-inline'/);
  const js = readFileSync(join(root, "configurer", "configurateur.js"), "utf8");
  for (const m of js.matchAll(/fetch\('([^']+)'/g)) {
    assert.ok(m[1].startsWith("https://le-radar.ca/") || !/^https?:/.test(m[1]), `fetch hors CSP : ${m[1]}`);
  }
});
