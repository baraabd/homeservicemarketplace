import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('../../', import.meta.url));
const platformModule =
  /^(?:@revenuecat\/|@capacitor\/|@aparajita\/capacitor-|capacitor-|cordova-|react-native(?:\/|$)|expo(?:\/|-|$))/;
const hardware = new Set([
  'Capacitor',
  'cordova',
  'localStorage',
  'sessionStorage',
  'navigator',
  'PushManager',
  'Notification',
]);

export function checkSource(path, text) {
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const shared = path.startsWith('packages/');
  const errors = [];
  function visit(node) {
    const parent = node.parent;
    let violation;
    if (
      ts.isStringLiteralLike(node) &&
      (ts.isImportDeclaration(parent) ||
        ts.isExportDeclaration(parent) ||
        ts.isExternalModuleReference(parent) ||
        (ts.isLiteralTypeNode(parent) && ts.isImportTypeNode(parent.parent)) ||
        (ts.isCallExpression(parent) &&
          (parent.expression.kind === ts.SyntaxKind.ImportKeyword ||
            parent.expression.getText(file) === 'require')))
    ) {
      const module = node.text.replaceAll('\\', '/');
      if (platformModule.test(module) || (shared && /(^|\/)(?:apps|runtime)(?:\/|$)/.test(module)))
        violation = 'container import ' + module;
    }
    if (
      shared &&
      ts.isIdentifier(node) &&
      hardware.has(node.text) &&
      !(ts.isPropertySignature(parent) && node === parent.name)
    )
      violation = 'device API ' + node.text;
    if (
      shared &&
      ts.isElementAccessExpression(node) &&
      ts.isStringLiteralLike(node.argumentExpression) &&
      hardware.has(node.argumentExpression.text)
    )
      violation = 'device API lookup';
    if (violation)
      errors.push(
        path +
          ':' +
          (file.getLineAndCharacterOfPosition(node.getStart()).line + 1) +
          ' ' +
          violation,
      );
    ts.forEachChild(node, visit);
  }
  ts.forEachChild(file, visit);
  return errors;
}

export function checkRepository() {
  const errors = [];
  for (const project of readdirSync(join(root, 'packages'), { withFileTypes: true })) {
    if (!project.isDirectory()) continue;
    const base = join(root, 'packages', project.name);
    const manifest = JSON.parse(readFileSync(join(base, 'package.json'), 'utf8'));
    for (const group of [
      'dependencies',
      'devDependencies',
      'optionalDependencies',
      'peerDependencies',
    ])
      for (const name of Object.keys(manifest[group] ?? {}))
        if (platformModule.test(name)) errors.push(project.name + ': ' + name);
    if (existsSync(join(base, 'src'))) inspect(join(base, 'src'));
  }
  inspect(join(root, 'apps/web/src'));
  function inspect(base) {
    for (const name of readdirSync(base, { recursive: true })) {
      if (!/\.[cm]?[jt]sx?$/.test(name) || /\.(test|spec)\./.test(name)) continue;
      const path = relative(root, join(base, name)).split(sep).join('/');
      if (!path.startsWith('apps/web/src/runtime/'))
        errors.push(...checkSource(path, readFileSync(join(base, name), 'utf8')));
    }
  }
  if (errors.length) throw new Error(errors.join('\n'));
  console.log('Runtime boundaries passed');
}
if (import.meta.main) checkRepository();
