#!/usr/bin/env node
/**
 * Unused-export finder using the TypeScript compiler API that is already a
 * dev dependency (CODE_HEALTH_AUDIT.md, Part A3). No knip/ts-prune install.
 *
 * For every export of a module under src/, counts references from other
 * files, split into src/ and tests/. Prints exports that nothing else in src/
 * uses: "test-only" (only tests use it) and "unused" (nothing does). An
 * export used only inside its own file is reported as "local-only", which
 * means the `export` keyword could go.
 *
 * Usage: node scripts/audit/unused-exports.mjs
 */
import ts from 'typescript';
import { resolve, relative } from 'node:path';

const root = process.cwd();
const configPath = resolve(root, 'tsconfig.app.json');
const cfg = ts.readConfigFile(configPath, ts.sys.readFile);
const parsed = ts.parseJsonConfigFileContent(cfg.config, ts.sys, root);
const program = ts.createProgram(parsed.fileNames, { ...parsed.options, noEmit: true });
const checker = program.getTypeChecker();

const rel = (f) => relative(root, f).replace(/\\/g, '/');
const files = program.getSourceFiles().filter((sf) => !sf.isDeclarationFile && !rel(sf.fileName).startsWith('node_modules'));

/** Resolve aliases (imports, re-exports) down to the declared symbol. */
function target(sym) {
  let s = sym;
  for (let i = 0; i < 10 && s && s.flags & ts.SymbolFlags.Alias; i++) s = checker.getAliasedSymbol(s);
  return s;
}

// 1. Collect exports of src/ modules.
const exportsBySymbol = new Map(); // symbol -> { file, name, src:Set, tests:Set, local:number }
for (const sf of files) {
  const f = rel(sf.fileName);
  if (!f.startsWith('src/')) continue;
  const modSym = checker.getSymbolAtLocation(sf);
  if (!modSym) continue;
  for (const exp of checker.getExportsOfModule(modSym)) {
    const t = target(exp);
    if (!t || exportsBySymbol.has(t)) continue;
    exportsBySymbol.set(t, { file: f, name: exp.getName(), src: new Set(), tests: new Set(), local: 0 });
  }
}

// 2. Walk every identifier in every file and attribute references.
for (const sf of files) {
  const f = rel(sf.fileName);
  const visit = (node) => {
    if (ts.isIdentifier(node)) {
      const parent = node.parent;
      const isDeclName = parent && parent.name === node && (
        ts.isFunctionDeclaration(parent) || ts.isVariableDeclaration(parent) || ts.isClassDeclaration(parent) ||
        ts.isInterfaceDeclaration(parent) || ts.isTypeAliasDeclaration(parent) || ts.isEnumDeclaration(parent));
      const isImportSpec = parent && (ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent) || ts.isImportClause(parent));
      if (!isDeclName && !isImportSpec) {
        const sym = checker.getSymbolAtLocation(node);
        const t = sym && target(sym);
        const entry = t && exportsBySymbol.get(t);
        if (entry) {
          if (f === entry.file) entry.local++;
          else if (f.startsWith('tests/')) entry.tests.add(f);
          else entry.src.add(f);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
}

const rows = [...exportsBySymbol.values()].filter((e) => e.src.size === 0);
const unused = rows.filter((e) => e.tests.size === 0 && e.local === 0);
const localOnly = rows.filter((e) => e.tests.size === 0 && e.local > 0);
const testOnly = rows.filter((e) => e.tests.size > 0);

const print = (title, list, extra) => {
  console.log(`\n## ${title} (${list.length})`);
  for (const e of list.sort((a, b) => a.file.localeCompare(b.file) || a.name.localeCompare(b.name))) {
    console.log(`${e.file}  ${e.name}${extra ? '  ' + extra(e) : ''}`);
  }
};
console.log(`Scanned ${exportsBySymbol.size} exports from src/.`);
print('unused: no reference anywhere outside the declaration', unused);
print('test-only: referenced by tests, never by other src files', testOnly, (e) => `<- ${[...e.tests].join(', ')}${e.local ? ` (+${e.local} local)` : ''}`);
print('local-only: used in its own file only, export keyword unnecessary', localOnly, (e) => `(${e.local} local refs)`);
