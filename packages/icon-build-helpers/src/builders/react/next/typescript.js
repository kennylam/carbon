/**
 * Copyright IBM Corp. 2023
 *
 * This source code is licensed under the Apache-2.0 license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

const fs = require('fs-extra');
const path = require('path');
const templates = require('./templates');

function emitIconComponent(compileOpts) {
  // loaded here: `typescript` is ESM-only, and Jest loads this module for `Metadata`
  const { API } = require('typescript/sync');
  const {
    diagnosticToMessage,
    loadBaseTsCompilerOpts,
  } = require('typescript-config-carbon');
  const baseOpts = loadBaseTsCompilerOpts();
  const options = { ...baseOpts, ...compileOpts };
  const iconComponentPath = path.resolve(__dirname, '../components/Icon.tsx');
  const api = new API({ cwd: path.dirname(iconComponentPath) });

  try {
    const program = api.createProgram([iconComponentPath], options);
    const emitResult = program.emit();
    const diagnostics = [
      ...program.getProgramDiagnostics(),
      ...program.getSyntacticDiagnostics(),
      ...program.getGlobalDiagnostics(),
      ...program.getSemanticDiagnostics(),
      ...program.getDeclarationDiagnostics(),
      ...emitResult.diagnostics,
    ];
    if (diagnostics.length > 0) {
      diagnostics.forEach((diagnostic) => {
        // eslint-disable-next-line no-console
        console.log(diagnosticToMessage(diagnostic));
      });
      throw new Error('Icon.tsx compilation failed');
    }
  } finally {
    api.close();
  }
}

async function copyCarbonIconType(outDir) {
  const srcPath = path.resolve(__dirname, '../components/CarbonIcon.d.ts');
  const destPath = path.resolve(outDir, 'CarbonIcon.d.ts');
  await fs.copyFile(srcPath, destPath);
}

async function writeModuleTypes(modules, outDir) {
  for (const m of modules) {
    const content =
      templates.banner +
      '\n' +
      "import type { CarbonIconType } from './CarbonIcon';\n" +
      `declare const ${m.name}: CarbonIconType;\n` +
      `export default ${m.name}\n`;
    const filename = path.resolve(outDir, m.filepath.replace(/\.js$/, '.d.ts'));
    await fs.writeFile(filename, content);
  }
}

async function writeBucketTypes(buckets, outDir) {
  for (const bucket of buckets) {
    const iconLines = [];
    for (const m of bucket.modules) {
      iconLines.push('declare const _' + m.name + ': CarbonIconType;');
    }
    const bucketModule = `generated/${bucket.id}`;
    const filepath = path.resolve(outDir, `${bucketModule}.d.ts`);
    const exports = bucket.modules.map((m) => `_${m.name} as ${m.name}`);
    const content =
      templates.banner +
      '\n' +
      "import type { CarbonIconType } from '../CarbonIcon';\n" +
      iconLines.join('\n') +
      `\nexport { ${exports.join(', ')} };\n`;
    await fs.writeFile(filepath, content);
  }
}

async function writeIndex(buckets, outDir) {
  const bucketModules = buckets.map((bucket) => `generated/${bucket.id}`);
  const indexContent =
    templates.banner +
    '\n' +
    "export { default as Icon } from './Icon';\n" +
    "export type { CarbonIconProps, CarbonIconType } from './CarbonIcon';\n" +
    bucketModules.map((path) => "export * from './" + path + "';").join('\n') +
    '\n';
  await fs.writeFile(path.resolve(outDir, 'index.d.ts'), indexContent);
}

async function writeTsDefinitions(modules, buckets, moduleKind, outDir) {
  emitIconComponent({ module: moduleKind, outDir });
  copyCarbonIconType(outDir);
  writeModuleTypes(modules, outDir);
  writeBucketTypes(buckets, outDir);
  writeIndex(buckets, outDir);
}

module.exports = {
  writeTsDefinitions,
};
