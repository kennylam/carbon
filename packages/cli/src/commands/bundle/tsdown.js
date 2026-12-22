/**
 * Copyright IBM Corp. 2019, 2025
 *
 * This source code is licensed under the Apache-2.0 license found in the
 * LICENSE file in the root directory of this source tree.
 */

import fs from 'fs-extra';
import path from 'path';
import { build } from 'tsdown';
import { API, formatDiagnosticsWithColorAndContext } from 'typescript/sync';
import {
  findPackageFolder,
  formatDependenciesIntoGlobals,
  formatGlobals,
} from './utils.js';

export default async function bundle(entrypoint, options) {
  const globals = options.globals ? formatGlobals(options.globals) : {};
  const { name, dts } = options;
  const packageFolder = await findPackageFolder(entrypoint);

  const outputFolders = [
    {
      format: 'esm',
      directory: path.join(packageFolder, 'es'),
    },
    {
      format: 'cjs',
      directory: path.join(packageFolder, 'lib'),
    },
    {
      format: 'umd',
      directory: path.join(packageFolder, 'umd'),
    },
  ];

  await Promise.all(outputFolders.map(({ directory }) => fs.remove(directory)));

  const packageJsonPath = path.join(packageFolder, 'package.json');
  const packageJson = await fs.readJson(packageJsonPath);
  const { dependencies = {} } = packageJson;
  const umdGlobals = {
    ...formatDependenciesIntoGlobals(dependencies),
    ...globals,
  };

  for (const { format, directory } of outputFolders) {
    await build({
      clean: false,
      // Emit declarations in a separate pass so we can mirror the same `.d.ts`
      // tree to `es`, `lib`, and `umd`.
      dts: false,
      entry: [entrypoint],
      deps: {
        neverBundle: Object.keys(dependencies),
      },
      failOnWarn: true,
      format,
      globalName: format === 'umd' ? name : undefined,
      outDir: directory,
      outputOptions(outputOptions) {
        const options = {
          ...outputOptions,
          entryFileNames: 'index.js',
        };

        if (format === 'umd') {
          return {
            ...options,
            globals: umdGlobals,
            name,
          };
        }

        return options;
      },
      // tsdown forces CJS to the Node platform, so CJS keeps browser
      // resolution through the Rolldown input option instead.
      ...(format === 'cjs'
        ? { inputOptions: { platform: 'browser' } }
        : { platform: 'browser' }),
      report: false,
      target: 'es2022',
    });
  }

  if (dts) {
    await emitDeclarations(packageFolder);
    await copyDeclarations(
      path.join(packageFolder, 'es'),
      path.join(packageFolder, 'lib')
    );
    await copyDeclarations(
      path.join(packageFolder, 'es'),
      path.join(packageFolder, 'umd')
    );
  }
}

async function copyDeclarations(fromDir, toDir) {
  const entries = await fs.readdir(fromDir, { withFileTypes: true });

  for (const entry of entries) {
    const fromPath = path.join(fromDir, entry.name);
    const toPath = path.join(toDir, entry.name);

    if (entry.isDirectory()) {
      await fs.ensureDir(toPath);
      await copyDeclarations(fromPath, toPath);
      continue;
    }

    if (entry.name.endsWith('.d.ts')) {
      await fs.copy(fromPath, toPath);
    }
  }
}

async function emitDeclarations(packageFolder) {
  const tsconfigPath = await findConfigFile(packageFolder, 'tsconfig.json');

  if (!tsconfigPath) {
    throw new Error(`Unable to find tsconfig.json in ${packageFolder}`);
  }

  const api = new API({ cwd: packageFolder });

  try {
    const configFile = api.readConfigFile(tsconfigPath);

    if (configFile.error) {
      throw new Error(formatDiagnostics([configFile.error], api));
    }

    const parsed = api.parseJsonConfigFileContent(configFile.config, {
      configFileName: tsconfigPath,
    });
    const testsDirectoryPattern = `${path.sep}__tests__${path.sep}`;
    const rootNames = parsed.fileNames.filter((filename) => {
      return !filename.includes(testsDirectoryPattern);
    });
    const program = api.createProgram(rootNames, {
      ...parsed.options,
      declaration: true,
      emitDeclarationOnly: true,
      noEmit: false,
      outDir: path.join(packageFolder, 'es'),
      skipLibCheck: true,
      types: [],
    });
    const emitResult = program.emit();
    const diagnostics = [
      ...parsed.errors,
      ...program.getConfigFileParsingDiagnostics(),
      ...program.getProgramDiagnostics(),
      ...program.getSyntacticDiagnostics(),
      ...program.getGlobalDiagnostics(),
      ...program.getSemanticDiagnostics(),
      ...program.getDeclarationDiagnostics(),
      ...emitResult.diagnostics,
    ];

    if (diagnostics.length > 0) {
      throw new Error(formatDiagnostics(diagnostics, program));
    }
  } finally {
    api.close();
  }
}

// Walks up from `directory` like the classic `ts.findConfigFile`.
async function findConfigFile(directory, fileName) {
  let current = path.resolve(directory);

  while (true) {
    const candidate = path.join(current, fileName);
    if (await fs.pathExists(candidate)) {
      return candidate;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return undefined;
    }
    current = parent;
  }
}

function formatDiagnostics(diagnostics, host) {
  return formatDiagnosticsWithColorAndContext(diagnostics, host);
}
